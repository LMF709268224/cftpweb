package handler

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	gccpb "github.com/afnandelfin620-star/cftptest/cftp/gcc"
)

// ListPipelines GET /api/pipelines
func (h *Handler) ListPipelines(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	var statusOpt *string
	if status != "" {
		switch strings.ToUpper(status) {
		case "DRAFT":
			status = "Draft"
		case "PUBLISHED", "ACTIVE":
			status = "Active"
		case "DEPRECATED":
			status = "Deprecated"
		}
		statusOpt = &status
	}

	req := &gccpb.ListPipelinesAdminRequest{
		Filters: &gccpb.PipelineAdminFilters{
			CategoryTips: r.URL.Query().Get("category_tips"),
			OnlyCurrent:  r.URL.Query().Get("only_current") == "true",
			Status:       statusOpt,
		},
		Cursor:   r.URL.Query().Get("page_token"),
		PageSize: parseUint32Query(r, "page_size"),
	}

	resp, err := h.Gcc.ListPipelinesAdmin(r.Context(), req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	if resp == nil {
		WriteError(w, http.StatusBadGateway, ErrInternal, "pipeline list response is missing")
		return
	}
	// Preserve protobuf's explicit empty collection/false values in the HTTP contract.
	pipelines := resp.GetPipelines()
	if pipelines == nil {
		pipelines = []*gccpb.PipelineSummary{}
	}
	WriteJSON(w, http.StatusOK, map[string]interface{}{
		"pipelines":   pipelines,
		"has_more":    resp.GetHasMore(),
		"next_cursor": resp.GetNextCursor(),
		"prev_cursor": resp.GetPrevCursor(),
	})
}

// CreatePipelineDraft POST /api/pipelines
func (h *Handler) CreatePipelineDraft(w http.ResponseWriter, r *http.Request) {
	var input struct {
		CategoryTips       string `json:"category_tips"`
		Name               string `json:"name"`
		Description        string `json:"description"`
		PipelineUlid       string `json:"pipeline_id"`
		PipelineGpath      string `json:"pipeline_gpath"`
		ThumbnailObjectKey string `json:"thumbnail_object_key"`
		ThumbnailFileHash  string `json:"thumbnail_file_hash"`
	}
	if err := ReadJSON(r, &input); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}

	req := gccpb.CreatePipelineDraftRequest{
		CategoryTips:       strings.TrimSpace(input.CategoryTips),
		Name:               strings.TrimSpace(input.Name),
		Description:        strings.TrimSpace(input.Description),
		PipelineUlid:       strings.TrimSpace(input.PipelineUlid),
		PipelineGpath:      strings.TrimSpace(input.PipelineGpath),
		ThumbnailObjectKey: strings.TrimSpace(input.ThumbnailObjectKey),
		ThumbnailFileHash:  strings.TrimSpace(input.ThumbnailFileHash),
	}
	if req.PipelineUlid == "" {
		req.PipelineUlid = newLmsID()
	}
	if !requireRequestFields(w, req.CategoryTips, "category_tips", req.Name, "name", req.PipelineGpath, "pipeline_gpath") {
		return
	}

	resp, err := h.Gcc.CreatePipelineDraft(r.Context(), &req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// DuplicatePipelineDraft POST /api/pipelines/{pipeline_id}/duplicate
func (h *Handler) DuplicatePipelineDraft(w http.ResponseWriter, r *http.Request) {
	fromPipelineID, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}

	var input struct {
		Name string `json:"name"`
	}
	if err := ReadJSON(r, &input); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}

	name := strings.TrimSpace(input.Name)
	if name == "" {
		name = "Pipeline Copy"
	}
	req := &gccpb.DuplicatePipelineDraftRequest{
		FromPipelineUlid: fromPipelineID,
		PipelineUlid:     newLmsID(),
		Name:             name,
	}
	if !requireRequestFields(w, req.FromPipelineUlid, "from_pipeline_id", req.PipelineUlid, "pipeline_id", req.Name, "name") {
		return
	}

	resp, err := h.Gcc.DuplicatePipelineDraft(r.Context(), req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, resp)
}

// UpdatePipelineStructure PUT /api/pipelines/{pipeline_id}/structure
func (h *Handler) UpdatePipelineStructure(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}
	var raw map[string]any
	if err := ReadJSON(r, &raw); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}
	for _, obsolete := range []string{"unlock_quals", "certs_quals", "certs"} {
		if _, exists := raw[obsolete]; exists {
			WriteError(w, http.StatusBadRequest, ErrInvalidRequest, obsolete+" is obsolete; use the current pipeline structure fields")
			return
		}
	}

	normalizePipelineStructureAliases(raw)
	stages, _ := raw["stages"].([]any)
	for i, stageValue := range stages {
		stage, _ := stageValue.(map[string]any)
		units, _ := stage["units"].([]any)
		for j, unitValue := range units {
			unit, _ := unitValue.(map[string]any)
			for _, field := range []string{"sort_order", "sortOrder"} {
				if _, exists := unit[field]; exists {
					WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "stages["+strconv.Itoa(i)+"].units["+strconv.Itoa(j)+"]."+field+" is not supported; course unit ordering cannot be configured")
					return
				}
			}
		}
	}
	var req gccpb.UpdatePipelineStructureRequest
	normalizedBody, err := json.Marshal(raw)
	if err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}
	if err := json.Unmarshal(normalizedBody, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}
	req.PipelineUlid = id
	if len(req.Stages) == 0 {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "stages is required")
		return
	}
	for i, stage := range req.Stages {
		if stage.StageUlid == "" {
			stage.StageUlid = newLmsID()
		}
		if !requireRequestField(w, stage.Name, "stages["+strconv.Itoa(i)+"].name") {
			return
		}
		if len(stage.Units) == 0 {
			WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "stages["+strconv.Itoa(i)+"].units is required")
			return
		}
		for j, unit := range stage.Units {
			if unit.UnitUlid == "" {
				unit.UnitUlid = newLmsID()
			}
			if unit.GetGlmsCourseGpath() == "" && unit.GetProgram() == "" {
				WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "stages["+strconv.Itoa(i)+"].units["+strconv.Itoa(j)+"] requires glms_course_gpath or program")
				return
			}
		}
	}

	resp, err := h.Gcc.UpdatePipelineStructure(r.Context(), &req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

func normalizePipelineStructureAliases(raw map[string]any) {
	stages, _ := raw["stages"].([]any)
	for _, stageValue := range stages {
		stage, ok := stageValue.(map[string]any)
		if !ok {
			continue
		}
		copyAlias(stage, "stage_ulid", "stage_id")
		units, _ := stage["units"].([]any)
		for _, unitValue := range units {
			unit, ok := unitValue.(map[string]any)
			if !ok {
				continue
			}
			copyAlias(unit, "unit_ulid", "unit_id")
			// Course references are logical paths. The GCC contract deliberately
			// rejects physical course ULIDs here, so do not translate legacy IDs.
			copyAlias(unit, "exam_ulid", "exam_id")
			copyAlias(unit, "cert_qual_ulid", "cert_qual_id")
			copyAlias(unit, "cert_pdf_template_ulid", "cert_pdf_template_id")
		}
	}
}

func copyAlias(record map[string]any, canonical string, legacy string) {
	if hasJSONValue(record[canonical]) || !hasJSONValue(record[legacy]) {
		return
	}
	record[canonical] = record[legacy]
}

func hasJSONValue(value any) bool {
	if value == nil {
		return false
	}
	if text, ok := value.(string); ok {
		return strings.TrimSpace(text) != ""
	}
	return true
}

// PublishPipeline POST /api/pipelines/{pipeline_id}/publish
func (h *Handler) PublishPipeline(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}
	var req gccpb.PublishPipelineRequest
	if err := ReadJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}
	req.PipelineUlid = id

	resp, err := h.Gcc.PublishPipeline(r.Context(), &req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// DeprecatePipeline POST /api/pipelines/{pipeline_id}/deprecate
func (h *Handler) DeprecatePipeline(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}

	resp, err := h.Gcc.DeprecatePipeline(r.Context(), &gccpb.DeprecatePipelineRequest{
		PipelineUlid: id,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// DeletePipeline DELETE /api/pipelines/{pipeline_id}
func (h *Handler) DeletePipeline(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}

	resp, err := h.Gcc.DeletePipeline(r.Context(), &gccpb.DeletePipelineRequest{
		PipelineUlid: id,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// UpdatePipelineMetadata PUT /api/pipelines/{pipeline_id}/metadata
func (h *Handler) UpdatePipelineMetadata(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}
	var req gccpb.UpdateMetadataRequest
	if err := ReadJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body")
		return
	}
	req.TargetUlid = id
	if req.NewName != nil && !requireRequestField(w, *req.NewName, "new_name") {
		return
	}
	if req.CategoryTips != nil && !requireRequestField(w, *req.CategoryTips, "category_tips") {
		return
	}

	resp, err := h.Gcc.UpdatePipelineMetadata(r.Context(), &req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// GetPipeline GET /api/pipelines/{pipeline_id}
func (h *Handler) GetPipeline(w http.ResponseWriter, r *http.Request) {
	id, ok := requiredURLParam(w, r, "pipeline_id")
	if !ok {
		return
	}
	req := &gccpb.GetPipelineRequest{
		Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: id},
	}

	resp, err := h.Gcc.GetPipeline(r.Context(), req)
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, resp)
}

// GetPipelineByGpath GET /api/pipelines/by-gpath?pipeline_gpath=...
func (h *Handler) GetPipelineByGpath(w http.ResponseWriter, r *http.Request) {
	gpath := strings.TrimSpace(r.URL.Query().Get("pipeline_gpath"))
	if !requireRequestField(w, gpath, "pipeline_gpath") {
		return
	}
	resp, err := h.Gcc.GetPipeline(r.Context(), &gccpb.GetPipelineRequest{
		Query: &gccpb.GetPipelineRequest_PipelineGpath{PipelineGpath: gpath},
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, resp)
}

// ListCatalogs GET /api/catalogs
func (h *Handler) ListCatalogs(w http.ResponseWriter, r *http.Request) {
	// TODO: 待微服务团队补充 GCC catalog 管理接口后接入；当前 GCC proto 已移除 ListCatalogs/CreateCatalog/UpdateCatalog。
	WriteError(w, http.StatusNotImplemented, ErrNotImplemented, "catalog management API is not available in current GCC proto")
}

// CreateCatalog POST /api/catalogs
func (h *Handler) CreateCatalog(w http.ResponseWriter, r *http.Request) {
	// TODO: 待微服务团队补充 GCC catalog 管理接口后接入；当前 GCC proto 已移除 ListCatalogs/CreateCatalog/UpdateCatalog。
	WriteError(w, http.StatusNotImplemented, ErrNotImplemented, "catalog management API is not available in current GCC proto")
}

// UpdateCatalog PUT /api/catalogs/{catalog_id}
func (h *Handler) UpdateCatalog(w http.ResponseWriter, r *http.Request) {
	// TODO: 待微服务团队补充 GCC catalog 管理接口后接入；当前 GCC proto 已移除 ListCatalogs/CreateCatalog/UpdateCatalog。
	WriteError(w, http.StatusNotImplemented, ErrNotImplemented, "catalog management API is not available in current GCC proto")
}
