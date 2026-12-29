package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"

	gccpb "github.com/afnandelfin620-star/cftptest/cftp/gcc"
	gcredspb "github.com/afnandelfin620-star/cftptest/cftp/gcreds"
	gexampb "github.com/afnandelfin620-star/cftptest/cftp/gexam"
	lmspb "github.com/afnandelfin620-star/cftptest/cftp/glms"
	mallpb "github.com/afnandelfin620-star/cftptest/cftp/gmall"
	gmbrpb "github.com/afnandelfin620-star/cftptest/cftp/gmbr"
	gprog "github.com/afnandelfin620-star/cftptest/cftp/gprog"
	gprogpb "github.com/afnandelfin620-star/cftptest/cftp/gprog"

	"github.com/go-chi/chi/v5"
	"github.com/oklog/ulid/v2"
	"google.golang.org/grpc/codes"
	gstatus "google.golang.org/grpc/status"
)

type bundleEligibilityBlocker struct {
	BlockerType string   `json:"blocker_type,omitempty"`
	Description string   `json:"description,omitempty"`
	Details     []string `json:"details,omitempty"`
}

type pipelineCourseSelection struct {
	Stages []pipelineStageCourseSelection `json:"stages"`
}

type pipelineStageCourseSelection struct {
	StageCcUlid string `json:"stage_cc_ulid"`
	IsPaid      *bool  `json:"is_paid"`
}

type bundleEligibilitySummary struct {
	Eligible    bool                       `json:"eligible"`
	CanUnlock   bool                       `json:"can_unlock"`
	CanPurchase bool                       `json:"can_purchase"`
	Blockers    []bundleEligibilityBlocker `json:"blockers,omitempty"`
}

type bundleEnrichmentState struct {
	candidateID              string
	locale                   string
	membershipHistory        []*gmbrpb.UserMembership
	activeMembershipByGpath  map[string]*gmbrpb.UserMembership
	loadedMembershipsByGpath map[string]bool
	ownedPipelineIDs         map[string]bool
	ownedPipelineIDsByGpath  map[string][]string
}

type bundleActiveOrderSummary struct {
	Action     string `json:"action"`
	OrderID    string `json:"order_id"`
	Status     string `json:"status,omitempty"`
	PayOrderID string `json:"pay_order_id,omitempty"`
	CanCancel  bool   `json:"can_cancel"`
	Message    string `json:"message,omitempty"`
}

type bundlePaymentPreviewSummary struct {
	QuoteToken            string                         `json:"quote_token"`
	Subtotal              int64                          `json:"subtotal"`
	DiscountTotal         int64                          `json:"discount_total"`
	TaxTotal              int64                          `json:"tax_total"`
	Total                 int64                          `json:"total"`
	Currency              string                         `json:"currency,omitempty"`
	Breakdown             []bundleCouponDiscount         `json:"breakdown"`
	Invalid               []bundleInvalidCoupon          `json:"invalid"`
	CanCheckout           bool                           `json:"can_checkout"`
	CheckoutBlockerReason string                         `json:"checkout_blocker_reason,omitempty"`
	PreviewPayAmount      int64                          `json:"preview_pay_amount"`
	TotalSavedAmount      int64                          `json:"total_saved_amount"`
	UnitsPreview          []*mallpb.UnitExemptionPreview `json:"units_preview,omitempty"`
}

type bundleCouponDiscount struct {
	Code        string  `json:"code,omitempty"`
	Name        string  `json:"name,omitempty"`
	Type        string  `json:"type,omitempty"`
	PercentOff  float64 `json:"percent_off,omitempty"`
	AmountOff   int64   `json:"amount_off,omitempty"`
	Discount    int64   `json:"discount"`
	Description string  `json:"description,omitempty"`
}

type bundleInvalidCoupon struct {
	Code   string `json:"code,omitempty"`
	Reason string `json:"reason,omitempty"`
}

type bundlePurchaseState struct {
	Eligibility      bundleEligibilitySummary     `json:"eligibility"`
	ActiveOrder      *bundleActiveOrderSummary    `json:"active_order,omitempty"`
	PaymentPreview   *bundlePaymentPreviewSummary `json:"payment_preview,omitempty"`
	ExemptionOptions *PipelineExemptionOptionsRsp `json:"exemption_options,omitempty"`
}

// ListPipelines  GET /api/mall/pipelines
func (h *Handler) ListPipelines(w http.ResponseWriter, r *http.Request) {
	locale := requestLocale(r)
	resp, err := h.Gcc.ListPipelines(r.Context(), &gccpb.ListPipelinesRequest{
		Filters: &gccpb.PipelineFilters{
			CandidateUlid: CandidateID(r),
			CategoryTips:  r.URL.Query().Get("category_tips"),
		},
		Cursor:   r.URL.Query().Get("page_token"),
		PageSize: parseUint32Query(r, "page_size"),
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	out := ListPipelinesRsp{
		Pipelines:  make([]PipelineConfig, 0, len(resp.GetPipelines())),
		HasMore:    resp.GetHasMore(),
		NextCursor: resp.GetNextCursor(),
		PrevCursor: resp.GetPrevCursor(),
	}

	// TODO: wait for GCC catalog management/list API to support grouped browsing.
	for _, pipeline := range resp.GetPipelines() {
		var pipelineForOutput *gccpb.PipelineConfig
		detailResp, err := h.Gcc.GetPipeline(r.Context(), &gccpb.GetPipelineRequest{
			Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: pipeline.GetPipelineUlid()},
		})
		if err != nil {
			slog.Warn("Failed to get pipeline detail for mall list", "error", err, "pipeline_id", pipeline.GetPipelineUlid())
		} else {
			pipelineForOutput = detailResp
		}
		if pipelineForOutput == nil {
			pipelineForOutput = pipelineSummaryToConfig(pipeline)
		}
		finalEligibilityResp, err := h.Gcc.GetPipelineFinalEligibility(r.Context(), &gccpb.GetPipelineFinalEligibilityRequest{
			PipelineUlid: pipeline.GetPipelineUlid(),
		})
		if err != nil {
			HandleGrpcError(w, err)
			return
		}
		pipelineForOutput.FinalAuditQuals = finalEligibilityResp.GetFinalAuditQuals()
		pipelineForOutput.AwardCerts = finalEligibilityResp.GetAwardCerts()
		pipelineForOutput = h.localizedPipeline(r.Context(), pipelineForOutput, locale)

		config := toPipelineConfig(pipelineForOutput)
		if count, ok := h.pipelinePurchaseCount(r, config.PipelineUlid); ok {
			config.PurchaseCount = &count
		}
		out.Pipelines = append(out.Pipelines, config)
	}

	WriteJSON(w, http.StatusOK, out)
}

func (h *Handler) pipelinePurchaseCount(r *http.Request, pipelineID string) (int32, bool) {
	pipelineID = strings.TrimSpace(pipelineID)
	if pipelineID == "" {
		return 0, false
	}
	resp, err := h.Gprog.GetPipelineCount(r.Context(), &gprog.GetPipelineCountRequest{
		Filters: &gprog.PipelineFilters{
			PipelineCcUlid: pipelineID,
		},
		Limit: exactCountLimit,
	})
	if err != nil {
		slog.Warn("Failed to get pipeline purchase count", "error", err, "pipeline_id", pipelineID)
		return 0, false
	}
	return int32(resp.GetCount()), true
}

// GetPipelineDetail  GET /api/mall/pipelines/{id}
func (h *Handler) GetPipelineDetail(w http.ResponseWriter, r *http.Request) {
	candidateID := CandidateID(r)
	pipelineID := strings.TrimSpace(chi.URLParam(r, "pipelineId"))
	if !requireRequestField(w, pipelineID, "pipeline_id") {
		return
	}
	ctx := r.Context()
	// 1. load static pipeline config
	gccResp, err := h.Gcc.GetPipeline(ctx, &gccpb.GetPipelineRequest{
		Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: pipelineID},
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	gccResp = h.localizedPipeline(ctx, gccResp, requestLocale(r))

	out := PipelineDetailRsp{
		Config: toPipelineConfig(gccResp),
	}

	progResp, err := h.Gprog.ListCandidatePipelines(ctx, &gprogpb.ListCandidatePipelinesReq{
		CandidateUlid: candidateID,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	for _, p := range progResp.GetPipelines() {
		if p.GetPipelineCcUlid() == gccResp.GetPipelineUlid() {
			out.Instance = toPipelineSummary(p)
			break
		}
	}

	WriteJSON(w, http.StatusOK, out)
}

// GetPipelineRuntime GET /api/mall/pipelines/{id}/runtime
func (h *Handler) GetPipelineRuntime(w http.ResponseWriter, r *http.Request) {
	candidateID := CandidateID(r)
	pipelineID := strings.TrimSpace(chi.URLParam(r, "pipelineId"))
	if !requireRequestField(w, pipelineID, "pipeline_id") {
		return
	}
	ctx := r.Context()

	gccResp, err := h.Gcc.GetPipeline(ctx, &gccpb.GetPipelineRequest{
		Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: pipelineID},
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	gccResp = h.localizedPipeline(ctx, gccResp, requestLocale(r))

	out := PipelineRuntimeRsp{
		Config: toPipelineConfig(gccResp),
	}

	progResp, err := h.Gprog.ListCandidatePipelines(ctx, &gprogpb.ListCandidatePipelinesReq{
		CandidateUlid: candidateID,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	for _, p := range progResp.GetPipelines() {
		if p.GetPipelineCcUlid() != gccResp.GetPipelineUlid() {
			continue
		}
		out.Instance = toPipelineSummary(p)
		out.PipelineStatus = p.GetStatus().String()
		out.CurrentStageUlid = strings.TrimSpace(p.GetCurrentStageUlid())
		runtimeResp, runtimeErr := h.Gprog.GetPipelineDetail(ctx, &gprog.GetPipelineDetailReq{
			PipelineUlid: p.GetPipelineUlid(),
		})
		if runtimeErr != nil {
			HandleGrpcError(w, runtimeErr)
			return
		}
		mergeRuntimeStatuses(&out.Config, runtimeResp)
		h.enrichRuntimeExams(ctx, candidateID, &out.Config)
		if h.Lms != nil {
			enrollments, enrollmentErr := h.listCandidateEnrollments(ctx, candidateID)
			if enrollmentErr != nil {
				slog.Warn("failed to load candidate course access for pipeline runtime", "error", enrollmentErr, "candidate_id", candidateID)
			} else {
				mergeLearningAccess(&out.Config, enrollments)
			}
		}
		out.NextStep = buildPipelineNextStep(runtimeResp, gccResp, p)
		if runtimeResp.GetPipeline() != nil {
			out.PipelineStatus = runtimeResp.GetPipeline().GetStatus().String()
			out.CurrentStageUlid = strings.TrimSpace(runtimeResp.GetPipeline().GetCurrentStageUlid())
		}
		if h.Mall != nil {
			bundleUlid, bundleErr := h.sourceBundleUlidForPipeline(ctx, candidateID, gccResp.GetPipelineUlid(), p.GetPipelineUlid())
			if bundleErr != nil {
				slog.Warn(
					"failed to resolve source bundle for pipeline runtime",
					"candidate_id", candidateID,
					"pipeline_cc_ulid", gccResp.GetPipelineUlid(),
					"pipeline_ulid", p.GetPipelineUlid(),
					"error", bundleErr,
				)
			} else {
				out.BundleUlid = bundleUlid
			}
		}
		if stageDetails := runtimeResp.GetStages(); len(stageDetails) > 0 {
			for _, stage := range stageDetails {
				if stage == nil || stage.GetStage() == nil {
					continue
				}
				if out.CurrentStageUlid != "" && stage.GetStage().GetStageUlid() == out.CurrentStageUlid {
					out.CurrentStageName = stageConfigNameByID(gccResp, stage.GetStage().GetStageCcUlid())
					out.CurrentStageStatus = stage.GetStage().GetStatus().String()
					for _, unit := range stage.GetCourseUnits() {
						if unit == nil {
							continue
						}
						if unit.GetStatus() != gprog.CourseUnitStatus_COURSE_UNIT_STATUS_COMPLETED {
							out.CurrentUnitStatus = unit.GetStatus().String()
							break
						}
					}
					break
				}
			}
		}
		break
	}

	if out.NextStep.Action == "" {
		out.NextStep = buildPipelineNextStep(nil, gccResp, nil)
	}

	WriteJSON(w, http.StatusOK, out)
}

func mergeRuntimeStatuses(config *PipelineConfig, runtime *gprog.GetPipelineDetailRsp) {
	if config == nil || runtime == nil {
		return
	}
	stageIndexes := make(map[string]int, len(config.Stages))
	for index := range config.Stages {
		stageID := strings.TrimSpace(config.Stages[index].StageUlid)
		if stageID == "" {
			continue
		}
		stageIndexes[stageID] = index
	}

	if pipeline := runtime.GetPipeline(); pipeline != nil {
		rawSelection := strings.TrimSpace(pipeline.GetCourseSelectionJson())
		if rawSelection != "" {
			var selection pipelineCourseSelection
			if err := json.Unmarshal([]byte(rawSelection), &selection); err != nil {
				slog.Warn("failed to parse pipeline course selection", "error", err)
			} else {
				for _, selectedStage := range selection.Stages {
					stageIndex, ok := stageIndexes[strings.TrimSpace(selectedStage.StageCcUlid)]
					if !ok || selectedStage.IsPaid == nil {
						continue
					}
					isPaid := *selectedStage.IsPaid
					config.Stages[stageIndex].IsPaid = &isPaid
				}
			}
		}
	}

	for _, stageDetail := range runtime.GetStages() {
		if stageDetail == nil || stageDetail.GetStage() == nil {
			continue
		}
		stageCcID := strings.TrimSpace(stageDetail.GetStage().GetStageCcUlid())
		stageIndex, ok := stageIndexes[stageCcID]
		if !ok {
			continue
		}
		config.Stages[stageIndex].RuntimeStatus = stageDetail.GetStage().GetStatus().String()

		unitIndexes := make(map[string]int, len(config.Stages[stageIndex].Units))
		for unitIndex := range config.Stages[stageIndex].Units {
			unitID := strings.TrimSpace(config.Stages[stageIndex].Units[unitIndex].UnitUlid)
			if unitID == "" {
				continue
			}
			unitIndexes[unitID] = unitIndex
		}
		for _, unit := range stageDetail.GetCourseUnits() {
			if unit == nil {
				continue
			}
			unitCcID := strings.TrimSpace(unit.GetCourseUnitCcUlid())
			unitIndex, ok := unitIndexes[unitCcID]
			if !ok {
				continue
			}
			config.Stages[stageIndex].Units[unitIndex].RuntimeStatus = unit.GetStatus().String()
			config.Stages[stageIndex].Units[unitIndex].CourseUnitUlid = unit.GetCourseUnitUlid()
			config.Stages[stageIndex].Units[unitIndex].CurrentExamUlid = unit.GetExamUlid()
			// The runtime instance owns the physically bound GLMS course ULID.
			// GCC only provides the logical course GPath for editable config.
			config.Stages[stageIndex].Units[unitIndex].GlmsCourseUlid = unit.GetGlmsCourseUlid()
		}
	}
}

func mergeLearningAccess(config *PipelineConfig, enrollments []*lmspb.CandidateEnrollmentSummary) {
	if config == nil || len(enrollments) == 0 {
		return
	}

	courseEnrollments := make(map[string]*lmspb.CandidateEnrollmentSummary, len(enrollments))
	for _, enrollment := range enrollments {
		if enrollment == nil {
			continue
		}
		status := strings.TrimSpace(enrollment.GetStatus())
		for _, courseID := range candidateEnrollmentCourseIdentifiers(enrollment) {
			current, exists := courseEnrollments[courseID]
			if !exists || strings.TrimSpace(current.GetStatus()) == "" || strings.EqualFold(status, "completed") {
				courseEnrollments[courseID] = enrollment
			}
		}
	}

	for stageIndex := range config.Stages {
		for unitIndex := range config.Stages[stageIndex].Units {
			unit := &config.Stages[stageIndex].Units[unitIndex]
			enrollment, ok := courseEnrollments[strings.TrimSpace(unit.GlmsCourseUlid)]
			if !ok {
				continue
			}
			unit.HasLearningAccess = true
			unit.EnrollmentStatus = strings.TrimSpace(enrollment.GetStatus())
			progress := enrollment.GetProgressPercentage()
			unit.LearningProgressPercentage = &progress
		}
	}
}

// Use the runtime's current exam, never the exam configuration ID or a previous attempt.
func (h *Handler) enrichRuntimeExams(ctx context.Context, candidateID string, config *PipelineConfig) {
	if h.Gexam == nil || config == nil {
		return
	}
	for stageIndex := range config.Stages {
		for unitIndex := range config.Stages[stageIndex].Units {
			unit := &config.Stages[stageIndex].Units[unitIndex]
			if unit.CurrentExamUlid == "" || unit.CourseUnitUlid == "" {
				continue
			}
			exam, err := h.Gexam.GetExamDetail(ctx, &gexampb.GetExamRequest{ExamUlid: unit.CurrentExamUlid})
			if err != nil {
				slog.WarnContext(ctx, "failed to load runtime exam status", "exam_id", unit.CurrentExamUlid, "error", err)
				continue
			}
			if exam.GetExamUlid() != unit.CurrentExamUlid || exam.GetCandidateUlid() != candidateID || exam.GetCourseUnitUlid() != unit.CourseUnitUlid {
				slog.WarnContext(ctx, "runtime exam identity mismatch", "exam_id", unit.CurrentExamUlid)
				continue
			}
			unit.CurrentExam = &UnitExamSummary{
				Status:               exam.GetExamStatus(),
				AppointmentStartTime: exam.GetAppointmentStartTime(),
			}
		}
	}
}

// GetMallCourseSummary GET /api/mall/courses/{courseId}
func (h *Handler) GetMallCourseSummary(w http.ResponseWriter, r *http.Request) {
	courseID := strings.TrimSpace(chi.URLParam(r, "courseId"))
	if !requireRequestField(w, courseID, "course_id") {
		return
	}

	resp, err := h.Lms.GetCourseSummary(r.Context(), &lmspb.GetCourseSummaryCandidateRequest{
		CandidateUlid: CandidateID(r),
		CourseUlid:    courseID,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	resp.Course = h.localizedCourseSummary(r.Context(), resp.GetCourse(), requestLocale(r))
	WriteJSON(w, http.StatusOK, resp)
}

// GetMallCourseThumbnailURL GET /api/mall/courses/{courseId}/thumbnail-url
func (h *Handler) GetMallCourseThumbnailURL(w http.ResponseWriter, r *http.Request) {
	courseID := strings.TrimSpace(chi.URLParam(r, "courseId"))
	if !requireRequestField(w, courseID, "course_id") {
		return
	}

	summaryResp, err := h.Lms.GetCourseSummary(r.Context(), &lmspb.GetCourseSummaryCandidateRequest{
		CandidateUlid: CandidateID(r),
		CourseUlid:    courseID,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	objectKey := strings.TrimSpace(summaryResp.GetCourse().GetThumbnailObjectKey())
	if objectKey == "" {
		WriteJSON(w, http.StatusOK, GetAccessURLRsp{})
		return
	}

	viewResp, err := h.Lms.CreateViewURL(r.Context(), &lmspb.CreateViewURLCandidateRequest{
		CandidateUlid: CandidateID(r),
		ObjectKey:     objectKey,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusOK, GetAccessURLRsp{
		URL:       viewResp.GetViewUrl(),
		ExpiresAt: viewResp.GetExpiresAt(),
	})
}

// GetMallPipelineThumbnailURL GET /api/mall/pipelines/{pipelineId}/thumbnail-url
func (h *Handler) GetMallPipelineThumbnailURL(w http.ResponseWriter, r *http.Request) {
	pipelineID := strings.TrimSpace(chi.URLParam(r, "pipelineId"))
	if !requireRequestField(w, pipelineID, "pipeline_id") {
		return
	}

	viewResp, err := h.Gcc.GetPublicURL(r.Context(), &gccpb.GetPublicURLRequest{
		PipelineUlid: pipelineID,
	})
	if err != nil {
		slog.Warn("Failed to get pipeline thumbnail url", "error", err, "pipeline_id", pipelineID)
		WriteJSON(w, http.StatusOK, GetAccessURLRsp{})
		return
	}

	WriteJSON(w, http.StatusOK, GetAccessURLRsp{
		URL: viewResp.GetPublicUrl(),
	})
}

// ListBundles GET /api/mall/bundles
func (h *Handler) ListBundles(w http.ResponseWriter, r *http.Request) {
	candidateID := CandidateID(r)
	page := parsePositiveIntQuery(r, "page", 1)
	pageSize := parsePositiveIntQuery(r, "page_size", parsePositiveIntQuery(r, "limit", 20))
	if pageSize > 100 {
		pageSize = 100
	}
	offset := int64(page-1) * int64(pageSize)
	if r.URL.Query().Get("offset") != "" {
		offset = int64(parseNonNegativeIntQuery(r, "offset", int(offset)))
	}
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	includeUnavailable := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("include_unavailable")), "true")

	const fetchLimit uint32 = 100
	state := h.newBundleEnrichmentState(r.Context(), candidateID, requestLocale(r))
	filtered := make([]map[string]interface{}, 0)
	cursor := ""
	guard := newCursorScanGuard()
	for {
		resp, err := h.Mall.ListBundles(r.Context(), &mallpb.ListBundlesRequest{
			Cursor:   cursor,
			PageSize: fetchLimit,
		})
		if err != nil {
			HandleGrpcError(w, err)
			return
		}
		bundles := resp.GetBundles()
		for _, b := range bundles {
			if b == nil {
				continue
			}
			if status != "" && !strings.EqualFold(strings.TrimSpace(b.GetStatus()), status) {
				continue
			}
			enriched := h.enrichBundle(r.Context(), b, state)
			if !includeUnavailable && enriched["is_pipeline_bundle"] == true && enriched["pipeline_is_active"] == false {
				continue
			}
			filtered = append(filtered, enriched)
		}
		nextCursor, done, guardErr := guard.next(cursor, resp.GetHasMore(), resp.GetNextCursor())
		if guardErr != nil {
			HandleGrpcError(w, gstatus.Error(codes.Internal, guardErr.Error()))
			return
		}
		if done {
			break
		}
		cursor = nextCursor
	}

	total := len(filtered)
	if offset > int64(total) {
		offset = int64(total)
	}
	end := offset + int64(pageSize)
	if end > int64(total) {
		end = int64(total)
	}
	enrichedList := filtered[offset:end]

	WriteJSON(w, http.StatusOK, map[string]interface{}{
		"bundles":     enrichedList,
		"total":       total,
		"page":        page,
		"page_size":   pageSize,
		"offset":      int(offset),
		"total_pages": totalPages(total, pageSize),
	})
}

// GetBundleDetail GET /api/mall/bundles/{bundleId}
func (h *Handler) GetBundleDetail(w http.ResponseWriter, r *http.Request) {
	bundleId := strings.TrimSpace(chi.URLParam(r, "bundleId"))
	if !requireRequestField(w, bundleId, "bundle_id") {
		return
	}
	resp, err := h.Mall.GetBundle(r.Context(), &mallpb.GetBundleRequest{
		Query: &mallpb.GetBundleRequest_BundleUlid{BundleUlid: bundleId},
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, h.enrichBundle(r.Context(), resp.GetBundle(), h.newBundleEnrichmentState(r.Context(), CandidateID(r), requestLocale(r))))
}

// GetBundlePricingDetail GET /api/mall/bundles/{bundleId}/pricing-detail
func (h *Handler) GetBundlePricingDetail(w http.ResponseWriter, r *http.Request) {
	bundleId := strings.TrimSpace(chi.URLParam(r, "bundleId"))
	candidateID := CandidateID(r)
	if !requireRequestField(w, bundleId, "bundle_id") {
		return
	}
	resp, err := h.Mall.GetBundlePricingDetail(r.Context(), bundlePricingDetailRequest(r, bundleId, candidateID))
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]interface{}{
		"bundle":                  h.enrichBundle(r.Context(), resp.GetBundle(), h.newBundleEnrichmentState(r.Context(), candidateID, requestLocale(r))),
		"pricing_detail_json":     resp.GetPricingDetailJson(),
		"can_checkout":            resp.GetCanCheckout(),
		"checkout_blocker_reason": resp.GetCheckoutBlockerReason(),
		"preview_pay_amount":      resp.GetPreviewPayAmount(),
		"total_saved_amount":      resp.GetTotalSavedAmount(),
		"units_preview":           resp.GetUnitsPreview(),
	})
}

func bundlePricingDetailRequest(r *http.Request, bundleID, candidateID string) *mallpb.GetBundlePricingDetailRequest {
	return &mallpb.GetBundlePricingDetailRequest{
		Query:                  &mallpb.GetBundlePricingDetailRequest_BundleUlid{BundleUlid: bundleID},
		CandidateUlid:          candidateID,
		SelectedExemptionsJson: strings.TrimSpace(r.URL.Query().Get("selected_exemptions_json")),
		PaymentMode:            strings.TrimSpace(r.URL.Query().Get("payment_mode")),
	}
}

func extractPipelineGPath(bundle *mallpb.BundleInfo) string {
	if bundle == nil {
		return ""
	}
	var items []map[string]interface{}
	if err := json.Unmarshal([]byte(bundle.GetItemsJson()), &items); err != nil {
		return ""
	}
	for _, item := range items {
		if isPipelineBundleItem(item) {
			if gpath := mapString(item, "pipeline_gpath"); gpath != "" {
				return gpath
			}
		}
	}
	return ""
}

func looksLikeULID(value string) bool {
	return len(strings.TrimSpace(value)) == 26
}

func mapString(m map[string]interface{}, key string) string {
	if m == nil {
		return ""
	}
	value, ok := m[key]
	if !ok {
		return ""
	}
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case json.Number:
		return strings.TrimSpace(v.String())
	default:
		return ""
	}
}

func normalizeBundleItemType(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.ReplaceAll(value, "-", "_")
	return value
}

func isPipelineBundleItem(item map[string]interface{}) bool {
	for _, key := range []string{"item_type", "type", "itemType", "kind"} {
		itemType := normalizeBundleItemType(mapString(item, key))
		if itemType == "pipeline" || itemType == "pipeline_cc" || strings.Contains(itemType, "pipeline") {
			return true
		}
	}
	return false
}

func isActivePipelineStatus(status string) bool {
	normalized := strings.ToUpper(strings.TrimSpace(status))
	normalized = strings.TrimPrefix(normalized, "PIPELINE_STATUS_")
	return normalized == "ACTIVE" || normalized == "PUBLISHED"
}

func isMembershipBundleItem(item map[string]interface{}) bool {
	for _, key := range []string{"item_type", "type", "itemType", "kind"} {
		itemType := normalizeBundleItemType(mapString(item, key))
		if itemType == "membership" || strings.Contains(itemType, "membership") {
			return true
		}
	}
	return false
}

func extractMembershipID(bundle *mallpb.BundleInfo) string {
	if bundle == nil {
		return ""
	}
	itemsJSON := bundle.GetItemsJson()
	if itemsJSON != "" {
		var list []map[string]interface{}
		if err := json.Unmarshal([]byte(itemsJSON), &list); err == nil {
			for _, item := range list {
				for _, key := range []string{"membership_id", "membership_ulid"} {
					if idVal := mapString(item, key); looksLikeULID(idVal) {
						return idVal
					}
				}
				if !isMembershipBundleItem(item) {
					continue
				}
				for _, key := range []string{"ref_ulid", "item_id", "id"} {
					if idVal := mapString(item, key); looksLikeULID(idVal) {
						return idVal
					}
				}
			}
		}
		var obj map[string]interface{}
		if err := json.Unmarshal([]byte(itemsJSON), &obj); err == nil {
			if memberships, ok := obj["memberships"].([]interface{}); ok {
				for _, membership := range memberships {
					if idVal, ok := membership.(string); ok && looksLikeULID(idVal) {
						return idVal
					}
					if item, ok := membership.(map[string]interface{}); ok {
						for _, key := range []string{"ref_ulid", "item_id", "id", "membership_id", "membership_ulid"} {
							if idVal := mapString(item, key); looksLikeULID(idVal) {
								return idVal
							}
						}
					}
				}
			}
			for _, key := range []string{"membership_id", "membership_ulid", "membership"} {
				if idVal := mapString(obj, key); looksLikeULID(idVal) {
					return idVal
				}
			}
		}
	}
	return ""
}

func addMembershipBundleMetadata(target map[string]interface{}, membership *gmbrpb.Membership) string {
	if target == nil || membership == nil {
		return ""
	}
	membershipGpath := membership.GetMembershipGpath()
	target["membership_gpath"] = membershipGpath
	target["membership_name"] = membership.GetName()
	target["membership_status"] = membership.GetStatus()
	target["membership_tier_level"] = membership.GetTierLevel()
	target["membership_required_cred_respaths"] = membership.GetRequiredCredRespaths()
	return membershipGpath
}

func appendUniqueString(list []string, value string) []string {
	value = normalizeBundleItemType(value)
	if value == "" {
		return list
	}
	for _, existing := range list {
		if existing == value {
			return list
		}
	}
	return append(list, value)
}

func bundleItemTypes(bundle *mallpb.BundleInfo) []string {
	if bundle == nil {
		return []string{}
	}
	out := []string{}
	itemsJSON := bundle.GetItemsJson()
	if itemsJSON != "" {
		var list []map[string]interface{}
		if err := json.Unmarshal([]byte(itemsJSON), &list); err == nil {
			for _, item := range list {
				for _, key := range []string{"item_type", "type", "itemType", "kind"} {
					out = appendUniqueString(out, mapString(item, key))
				}
			}
		}
		var obj map[string]interface{}
		if err := json.Unmarshal([]byte(itemsJSON), &obj); err == nil {
			for _, key := range []string{"item_type", "type", "itemType", "kind"} {
				out = appendUniqueString(out, mapString(obj, key))
			}
			if _, ok := obj["pipelines"]; ok {
				out = appendUniqueString(out, "pipeline")
			}
			if _, ok := obj["memberships"]; ok {
				out = appendUniqueString(out, "membership")
			}
		}
	}
	gpath := strings.ToLower(strings.TrimSpace(bundle.GetBundleGpath()))
	if strings.Contains(gpath, "/pipeline/") {
		out = appendUniqueString(out, "pipeline")
	}
	if strings.Contains(gpath, "/mbr") || strings.Contains(gpath, "membership") {
		out = appendUniqueString(out, "membership")
	}
	return out
}

func defaultBundleEligibility() bundleEligibilitySummary {
	return bundleEligibilitySummary{
		Eligible:    true,
		CanPurchase: true,
		CanUnlock:   false,
		Blockers:    []bundleEligibilityBlocker{},
	}
}

func unavailableBundleEligibility(description string) bundleEligibilitySummary {
	return bundleEligibilitySummary{
		Eligible:    false,
		CanPurchase: false,
		CanUnlock:   false,
		Blockers: []bundleEligibilityBlocker{
			{
				BlockerType: "ELIGIBILITY_UNAVAILABLE",
				Description: description,
			},
		},
	}
}

func eligibilityFromBundle(resp *mallpb.CheckBundleEligibilityResponse) bundleEligibilitySummary {
	if resp == nil {
		return unavailableBundleEligibility("eligibility unavailable")
	}
	out := bundleEligibilitySummary{
		Eligible:    resp.GetEligible(),
		CanUnlock:   resp.GetCanUnlock(),
		CanPurchase: resp.GetCanPurchase(),
		Blockers:    make([]bundleEligibilityBlocker, 0, len(resp.GetBlockers())),
	}
	for _, blocker := range resp.GetBlockers() {
		if blocker == nil {
			continue
		}
		out.Blockers = append(out.Blockers, bundleEligibilityBlocker{
			BlockerType: blocker.GetBlockerType(),
			Description: blocker.GetDescription(),
			Details:     blocker.GetDetails(),
		})
	}
	return out
}

func isActiveMembershipStatus(status string) bool {
	status = strings.ToLower(strings.TrimSpace(status))
	return status == "active" || status == "membership_status_active"
}

func (h *Handler) newBundleEnrichmentState(ctx context.Context, candidateID string, locale string) *bundleEnrichmentState {
	state := &bundleEnrichmentState{
		candidateID:              strings.TrimSpace(candidateID),
		locale:                   normalizedLocale(locale),
		activeMembershipByGpath:  map[string]*gmbrpb.UserMembership{},
		loadedMembershipsByGpath: map[string]bool{},
		ownedPipelineIDs:         map[string]bool{},
		ownedPipelineIDsByGpath:  map[string][]string{},
	}
	if state.candidateID == "" {
		return state
	}
	if h.Gmbr != nil {
		resp, err := h.Gmbr.ListUserMemberships(ctx, &gmbrpb.ListUserMembershipsRequest{
			Filters: &gmbrpb.UserMembershipFilters{
				CandidateUlid: state.candidateID,
			},
			PageSize: 100,
		})
		if err != nil {
			slog.Warn("Failed to preload membership history for bundle list", "error", err, "candidate_id", state.candidateID)
		} else {
			state.membershipHistory = resp.GetUserMemberships()
		}
	}
	h.preloadOwnedPipelines(ctx, state)
	return state
}

func (h *Handler) preloadOwnedPipelines(ctx context.Context, state *bundleEnrichmentState) {
	if state == nil || state.candidateID == "" || h.Gprog == nil {
		return
	}
	resp, err := h.Gprog.ListCandidatePipelines(ctx, &gprogpb.ListCandidatePipelinesReq{
		CandidateUlid: state.candidateID,
	})
	if err != nil {
		slog.Warn("Failed to preload purchased certifications for bundle list", "error", err, "candidate_id", state.candidateID)
		return
	}
	for _, pipeline := range resp.GetPipelines() {
		if pipeline == nil {
			continue
		}
		pipelineID := strings.TrimSpace(pipeline.GetPipelineCcUlid())
		if pipelineID == "" {
			continue
		}
		state.ownedPipelineIDs[pipelineID] = true
		if h.Gcc == nil {
			continue
		}
		config, configErr := h.Gcc.GetPipeline(ctx, &gccpb.GetPipelineRequest{
			Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: pipelineID},
		})
		if configErr != nil {
			slog.Warn("Failed to load purchased certification config for bundle list", "error", configErr, "candidate_id", state.candidateID, "pipeline_id", pipelineID)
			continue
		}
		pipelineGpath := strings.TrimSpace(config.GetPipelineGpath())
		if pipelineGpath == "" {
			continue
		}
		matchingIDs := state.ownedPipelineIDsByGpath[pipelineGpath]
		alreadyRecorded := false
		for _, matchingID := range matchingIDs {
			if matchingID == pipelineID {
				alreadyRecorded = true
				break
			}
		}
		if !alreadyRecorded {
			state.ownedPipelineIDsByGpath[pipelineGpath] = append(matchingIDs, pipelineID)
		}
	}
}

func ownedPipelineID(state *bundleEnrichmentState, pipeline *gccpb.PipelineConfig) string {
	if state == nil || pipeline == nil {
		return ""
	}
	pipelineID := strings.TrimSpace(pipeline.GetPipelineUlid())
	if state.ownedPipelineIDs[pipelineID] {
		return pipelineID
	}
	pipelineGpath := strings.TrimSpace(pipeline.GetPipelineGpath())
	matchingIDs := state.ownedPipelineIDsByGpath[pipelineGpath]
	if pipelineGpath == "" || len(matchingIDs) != 1 {
		return ""
	}
	return matchingIDs[0]
}

func findMatchingMembershipRecord(records []*gmbrpb.UserMembership, membershipID string, membershipGpath string) *gmbrpb.UserMembership {
	membershipID = strings.TrimSpace(membershipID)
	membershipGpath = strings.TrimSpace(membershipGpath)
	for _, record := range records {
		if record == nil || !isActiveMembershipStatus(record.GetStatus()) {
			continue
		}
		if membershipGpath != "" && strings.TrimSpace(record.GetMembershipGpath()) == membershipGpath {
			return record
		}
		if membershipID != "" && strings.TrimSpace(record.GetMembershipUlid()) == membershipID {
			return record
		}
	}
	return nil
}

func (h *Handler) resolveActiveMembership(ctx context.Context, state *bundleEnrichmentState, membershipID string, membershipGpath string) *gmbrpb.UserMembership {
	if state == nil || state.candidateID == "" || h.Gmbr == nil {
		return nil
	}
	record := findMatchingMembershipRecord(state.membershipHistory, membershipID, membershipGpath)
	if record == nil {
		return nil
	}
	if membershipGpath == "" {
		return record
	}
	if state.loadedMembershipsByGpath[membershipGpath] {
		return state.activeMembershipByGpath[membershipGpath]
	}
	state.loadedMembershipsByGpath[membershipGpath] = true
	resp, err := h.Gmbr.GetActiveMembership(ctx, &gmbrpb.GetActiveMembershipRequest{
		CandidateUlid:   state.candidateID,
		MembershipGpath: membershipGpath,
	})
	if err != nil {
		slog.Warn("Failed to get active membership for bundle list", "error", err, "candidate_id", state.candidateID, "membership_gpath", membershipGpath)
		state.activeMembershipByGpath[membershipGpath] = record
		return record
	}
	state.activeMembershipByGpath[membershipGpath] = resp.GetMembership()
	if resp.GetMembership() != nil {
		return resp.GetMembership()
	}
	return record
}

func (h *Handler) bundleThumbnailURL(ctx context.Context, bundleID string) string {
	bundleID = strings.TrimSpace(bundleID)
	if bundleID == "" {
		return ""
	}
	resp, err := h.Mall.GetBundleThumbnailURL(ctx, &mallpb.GetBundleThumbnailURLRequest{
		BundleUlid: bundleID,
	})
	if err != nil {
		slog.Warn("Failed to get bundle thumbnail url during bundle list enrichment", "error", err, "bundle_id", bundleID)
		return ""
	}
	return strings.TrimSpace(resp.GetPublicUrl())
}

func isOpenMallOrderStatus(status string) bool {
	status = strings.ToUpper(strings.TrimSpace(status))
	if status == "" {
		return true
	}
	return !strings.Contains(status, "COMPLETED") &&
		!strings.Contains(status, "CANCEL") &&
		!strings.Contains(status, "FAILED")
}

func bundleOrderID(order interface{}) string {
	switch v := order.(type) {
	case *mallpb.BundleOrderSummary:
		if v == nil {
			return ""
		}
		return strings.TrimSpace(v.GetBundleOrderUlid())
	case *mallpb.BundleOrderDetail:
		if v == nil {
			return ""
		}
		return bundleOrderID(v.GetSummary())
	default:
		return ""
	}
}

func bundleOrderStatus(order interface{}) string {
	switch v := order.(type) {
	case *mallpb.BundleOrderSummary:
		if v == nil {
			return ""
		}
		return strings.TrimSpace(v.GetOrderStatus())
	case *mallpb.BundleOrderDetail:
		if v == nil {
			return ""
		}
		return bundleOrderStatus(v.GetSummary())
	default:
		return ""
	}
}

func bundleOrderPayID(order interface{}) string {
	switch v := order.(type) {
	case *mallpb.BundleOrderSummary:
		if v == nil {
			return ""
		}
		return strings.TrimSpace(v.GetBundlePayOrderUlid())
	case *mallpb.BundleOrderDetail:
		if v == nil {
			return ""
		}
		return bundleOrderPayID(v.GetSummary())
	default:
		return ""
	}
}

func toBundlePaymentPreviewSummary(resp *mallpb.PreviewPaymentResponse) *bundlePaymentPreviewSummary {
	if resp == nil {
		return nil
	}
	out := &bundlePaymentPreviewSummary{
		QuoteToken:            resp.GetQuoteToken(),
		Breakdown:             make([]bundleCouponDiscount, 0, len(resp.GetBreakdown())),
		Invalid:               make([]bundleInvalidCoupon, 0, len(resp.GetInvalid())),
		Subtotal:              resp.GetSubtotal(),
		DiscountTotal:         resp.GetDiscountTotal(),
		TaxTotal:              resp.GetTaxTotal(),
		Total:                 resp.GetTotal(),
		Currency:              resp.GetCurrency(),
		CanCheckout:           resp.GetCanCheckout(),
		CheckoutBlockerReason: resp.GetCheckoutBlockerReason(),
		PreviewPayAmount:      resp.GetPreviewPayAmount(),
		TotalSavedAmount:      resp.GetTotalSavedAmount(),
		UnitsPreview:          resp.GetUnitsPreview(),
	}
	for _, item := range resp.GetBreakdown() {
		if item == nil {
			continue
		}
		out.Breakdown = append(out.Breakdown, bundleCouponDiscount{
			Code:        item.GetCode(),
			Name:        item.GetName(),
			Type:        item.GetType(),
			PercentOff:  item.GetPercentOff(),
			AmountOff:   item.GetAmountOff(),
			Discount:    item.GetDiscount(),
			Description: item.GetDescription(),
		})
	}
	for _, item := range resp.GetInvalid() {
		if item == nil {
			continue
		}
		out.Invalid = append(out.Invalid, bundleInvalidCoupon{
			Code:   item.GetCode(),
			Reason: item.GetReason(),
		})
	}
	return out
}

func (h *Handler) previewPaymentSummary(ctx context.Context, candidateID string, bizType string, bizRefULID string) *bundlePaymentPreviewSummary {
	candidateID = strings.TrimSpace(candidateID)
	bizType = strings.TrimSpace(bizType)
	bizRefULID = strings.TrimSpace(bizRefULID)
	if candidateID == "" || bizType == "" || bizRefULID == "" {
		return nil
	}
	resp, err := h.Mall.PreviewPayment(ctx, &mallpb.PreviewPaymentRequest{
		CandidateUlid: candidateID,
		BizType:       bizType,
		BizRefUlid:    bizRefULID,
	})
	if err != nil {
		slog.Warn("Failed to preview bundle payment during enrichment", "error", err, "biz_type", bizType, "biz_ref_ulid", bizRefULID)
		return nil
	}
	return toBundlePaymentPreviewSummary(resp)
}

func (h *Handler) activeBundleOrder(ctx context.Context, candidateID string, bundleID string, bundleGpath string, eligibility bundleEligibilitySummary) (*bundleActiveOrderSummary, *bundlePaymentPreviewSummary) {
	candidateID = strings.TrimSpace(candidateID)
	bundleID = strings.TrimSpace(bundleID)
	if candidateID == "" || bundleID == "" {
		return nil, nil
	}
	orders, err := h.listCandidateBundleOrders(ctx, candidateID, bundleID, 20)
	if err != nil {
		slog.Warn("Failed to load active bundle order during enrichment", "error", err, "candidate_id", candidateID, "bundle_id", bundleID)
		return nil, nil
	}
	for _, item := range orders {
		if item == nil || !isOpenMallOrderStatus(item.GetOrderStatus()) {
			continue
		}
		var order interface{} = item
		detailResp, err := h.Mall.GetBundleOrderDetail(ctx, &mallpb.GetBundleOrderDetailRequest{
			BundleOrderUlid: item.GetBundleOrderUlid(),
		})
		if err != nil {
			slog.Warn("Failed to load active bundle order detail during enrichment", "error", err, "bundle_order_ulid", item.GetBundleOrderUlid())
		} else if detailResp.GetFound() && detailResp.GetDetail() != nil {
			order = detailResp.GetDetail()
		}

		orderID := bundleOrderID(order)
		if orderID == "" {
			continue
		}
		active := &bundleActiveOrderSummary{
			Action:     "purchase",
			OrderID:    orderID,
			Status:     bundleOrderStatus(order),
			PayOrderID: bundleOrderPayID(order),
			CanCancel:  canCancelBusinessOrder(orderBizBundlePurchase, bundleOrderStatus(order)),
			Message:    "in-progress purchase order exists",
		}
		return active, h.previewPaymentSummary(ctx, candidateID, orderBizBundlePurchase, orderID)
	}

	// If not found for exact bundle, but we are BLOCKED by an in-progress purchase
	hasBlocker := false
	for _, b := range eligibility.Blockers {
		if b.BlockerType == "IN_PROGRESS_PURCHASE" {
			hasBlocker = true
			break
		}
	}

	if hasBlocker {
		// Search ALL bundle orders for this candidate to find the blocking one
		ordersAll, err := h.listCandidateBundleOrders(ctx, candidateID, "", 50)
		if err == nil {
			for _, item := range ordersAll {
				if item == nil || !isOpenMallOrderStatus(item.GetOrderStatus()) {
					continue
				}
				var order interface{} = item
				detailResp, err := h.Mall.GetBundleOrderDetail(ctx, &mallpb.GetBundleOrderDetailRequest{
					BundleOrderUlid: item.GetBundleOrderUlid(),
				})
				if err == nil && detailResp.GetFound() && detailResp.GetDetail() != nil {
					order = detailResp.GetDetail()
				}

				orderID := bundleOrderID(order)
				if orderID == "" {
					continue
				}
				active := &bundleActiveOrderSummary{
					Action:     "purchase",
					OrderID:    orderID,
					Status:     bundleOrderStatus(order),
					PayOrderID: bundleOrderPayID(order),
					CanCancel:  canCancelBusinessOrder(orderBizBundlePurchase, bundleOrderStatus(order)),
					Message:    "in-progress purchase order exists",
				}
				// Check if the order actually matches the current bundle ID
				var orderBundleID string
				if summary, ok := order.(*mallpb.BundleOrderSummary); ok && summary != nil {
					orderBundleID = summary.GetBundleUlid()
				} else if detail, ok := order.(*mallpb.BundleOrderDetail); ok && detail != nil && detail.GetSummary() != nil {
					orderBundleID = detail.GetSummary().GetBundleUlid()
				}

				if strings.TrimSpace(orderBundleID) == bundleID {
					return active, h.previewPaymentSummary(ctx, candidateID, orderBizBundlePurchase, orderID)
				}

				if strings.TrimSpace(orderBundleID) != "" && strings.TrimSpace(bundleGpath) != "" {
					bResp, err := h.Mall.GetBundle(ctx, &mallpb.GetBundleRequest{
						Query: &mallpb.GetBundleRequest_BundleUlid{BundleUlid: strings.TrimSpace(orderBundleID)},
					})
					if err == nil && bResp.GetBundle() != nil {
						if bResp.GetBundle().GetBundleGpath() == bundleGpath {
							return active, h.previewPaymentSummary(ctx, candidateID, orderBizBundlePurchase, orderID)
						}
					}
				}

				// Return nil for preview so UI only shows Cancel, not Pay for another bundle
				return active, nil
			}
		}

	}

	return nil, nil
}

func (h *Handler) listCandidateBundleOrders(ctx context.Context, candidateID, bundleID string, pageSize uint32) ([]*mallpb.BundleOrderSummary, error) {
	orders := make([]*mallpb.BundleOrderSummary, 0)
	cursor := ""
	guard := newCursorScanGuard()
	for {
		resp, err := h.Mall.ListBundleOrders(ctx, &mallpb.ListBundleOrdersRequest{
			Filters: &mallpb.BundleOrderFilters{
				CandidateUlid: candidateID,
				BundleUlid:    bundleID,
			},
			Cursor:   cursor,
			PageSize: pageSize,
		})
		if err != nil {
			return nil, err
		}
		if resp == nil {
			return nil, gstatus.Error(codes.Internal, "empty bundle orders response")
		}
		orders = append(orders, resp.GetItems()...)
		nextCursor, done, guardErr := guard.next(cursor, resp.GetHasMore(), resp.GetNextCursor())
		if guardErr != nil {
			return nil, gstatus.Error(codes.Internal, guardErr.Error())
		}
		if done {
			return orders, nil
		}
		cursor = nextCursor
	}
}

func (h *Handler) pipelineExemptionOptions(ctx context.Context, candidateID string, pipelineID string, locale string) *PipelineExemptionOptionsRsp {
	candidateID = strings.TrimSpace(candidateID)
	pipelineID = strings.TrimSpace(pipelineID)
	if candidateID == "" || pipelineID == "" {
		return nil
	}

	pipeline, err := h.Gcc.GetPipeline(ctx, &gccpb.GetPipelineRequest{
		Query: &gccpb.GetPipelineRequest_PipelineUlid{PipelineUlid: pipelineID},
	})
	if err != nil {
		slog.Warn("Failed to load pipeline for exemption options during enrichment", "error", err, "pipeline_id", pipelineID)
		return nil
	}
	pipeline = h.localizedPipeline(ctx, pipeline, locale)

	out := PipelineExemptionOptionsRsp{
		Stages: make([]PipelineExemptionStage, 0, len(pipeline.GetStages())),
	}
	defCache := map[string]*gcredspb.CredentialDefinition{}
	checkCache := map[string]*gcredspb.CheckCandidateQualificationResponse{}

	for stageIndex, stage := range pipeline.GetStages() {
		stageOut := PipelineExemptionStage{
			Index:     int32(stageIndex),
			StageUlid: stage.GetStageUlid(),
			StageName: stage.GetName(),
			SortOrder: stage.GetSortOrder(),
			Units:     []PipelineExemptionUnit{},
		}
		for _, unit := range stage.GetUnits() {
			qualIDs := compactStrings(unit.GetExemptionQuals())
			if !unit.GetAllowExemption() || len(qualIDs) == 0 {
				continue
			}
			unitOut := PipelineExemptionUnit{
				UnitUlid:       unit.GetUnitUlid(),
				UnitName:       unit.GetName(),
				AllowExemption: true,
				ExemptionQuals: make([]PipelineExemptionQual, 0, len(qualIDs)),
			}
			for _, qualID := range qualIDs {
				def := h.cachedCredentialDefinition(ctx, defCache, qualID, locale)
				check := h.cachedCandidateQualification(ctx, checkCache, candidateID, qualID)
				qualOut := PipelineExemptionQual{
					QualId: qualID,
				}
				if def != nil {
					qualOut.Name = def.GetName()
					qualOut.Description = def.GetDescription()
					qualOut.Category = def.GetCategory()
				}
				if qualOut.Name == "" {
					qualOut.Name = qualID
				}
				if check != nil {
					qualOut.Eligible = check.GetEligible()
					qualOut.CredentialStatus = check.GetCredentialStatus().String()
					qualOut.Message = check.GetMessage()
				} else {
					qualOut.Message = "qualification status unavailable"
				}
				if qualOut.Eligible {
					unitOut.Qualified = true
				}
				unitOut.ExemptionQuals = append(unitOut.ExemptionQuals, qualOut)
			}
			if unitOut.Qualified {
				unitOut.Message = "eligible for exemption"
			} else {
				unitOut.Message = "missing active qualification for exemption"
			}
			stageOut.Units = append(stageOut.Units, unitOut)
		}
		if len(stageOut.Units) > 0 {
			out.Stages = append(out.Stages, stageOut)
		}
	}

	return &out
}

func (h *Handler) cachedCredentialDefinition(ctx context.Context, cache map[string]*gcredspb.CredentialDefinition, qualID string, locale string) *gcredspb.CredentialDefinition {
	if def, ok := cache[qualID]; ok {
		return def
	}
	def, err := h.Creds.GetCredentialDefinitionDetail(ctx, &gcredspb.GetCredentialDefinitionDetailRequest{
		CredDefUlid: qualID,
	})
	if err != nil {
		slog.Warn("Failed to load credential definition for exemption option", "error", err, "qual_id", qualID)
		cache[qualID] = nil
		return nil
	}
	def = h.localizedCredentialDefinition(ctx, def, locale)
	cache[qualID] = def
	return def
}

func (h *Handler) cachedCandidateQualification(ctx context.Context, cache map[string]*gcredspb.CheckCandidateQualificationResponse, candidateID string, qualID string) *gcredspb.CheckCandidateQualificationResponse {
	if check, ok := cache[qualID]; ok {
		return check
	}
	check, err := h.Creds.CheckCandidateQualification(ctx, &gcredspb.CheckCandidateQualificationRequest{
		CandidateUlid: candidateID,
		CredDefUlid:   qualID,
	})
	if err != nil {
		slog.Warn("Failed to check candidate qualification for exemption option", "error", err, "candidate_id", candidateID, "qual_id", qualID)
		cache[qualID] = nil
		return nil
	}
	cache[qualID] = check
	return check
}

func (h *Handler) bundlePurchaseState(ctx context.Context, state *bundleEnrichmentState, bundleID string, bundleGpath string, pipelineID string, eligibility bundleEligibilitySummary) bundlePurchaseState {
	out := bundlePurchaseState{
		Eligibility: eligibility,
	}
	if state == nil || strings.TrimSpace(state.candidateID) == "" {
		return out
	}
	activeOrder, preview := h.activeBundleOrder(ctx, state.candidateID, bundleID, bundleGpath, eligibility)
	if activeOrder != nil {
		out.ActiveOrder = activeOrder
		out.PaymentPreview = preview
	}
	if pipelineID != "" && (eligibilityAllowsExemptionManagement(eligibility) || out.ActiveOrder != nil) {
		out.ExemptionOptions = h.pipelineExemptionOptions(ctx, state.candidateID, pipelineID, state.locale)
	}
	return out
}

func eligibilityAllowsExemptionManagement(eligibility bundleEligibilitySummary) bool {
	if eligibility.CanPurchase {
		return true
	}
	if len(eligibility.Blockers) == 0 {
		return false
	}
	for _, blocker := range eligibility.Blockers {
		switch strings.ToUpper(strings.TrimSpace(blocker.BlockerType)) {
		case "EXEMPTION_DOCUMENTS_PENDING_UPLOAD", "EXEMPTION_UNDER_REVIEW":
		default:
			return false
		}
	}
	return true
}

func (h *Handler) enrichBundle(ctx context.Context, b *mallpb.BundleInfo, state *bundleEnrichmentState) map[string]interface{} {
	pipelineGpath := extractPipelineGPath(b)
	pipelineID := ""
	membershipID := extractMembershipID(b)
	itemTypes := bundleItemTypes(b)
	eligibility := defaultBundleEligibility()
	membershipGpath := ""
	locale := ""
	if state != nil {
		locale = state.locale
	}
	bundleName := b.GetName()
	bundleDescription := b.GetDescription()
	if state != nil {
		if translation := h.bundleTranslation(ctx, b.GetBundleUlid(), locale); translation != nil {
			bundleName = translatedText(bundleName, translation.GetName())
			bundleDescription = translatedText(bundleDescription, translation.GetDescription())
		}
	}
	m := map[string]interface{}{
		"bundle_id":            b.GetBundleUlid(),
		"bundle_gpath":         b.GetBundleGpath(),
		"version":              b.GetVersion(),
		"name":                 bundleName,
		"description":          bundleDescription,
		"detail_url":           b.GetDetailUrl(),
		"items_json":           b.GetItemsJson(),
		"thumbnail_object_key": b.GetThumbnailObjectKey(),
		"thumbnail_file_hash":  b.GetThumbnailFileHash(),
		"status":               b.GetStatus(),
		"is_current":           b.GetIsCurrent(),
		"created_at":           b.GetCreatedAt(),
		"updated_at":           b.GetUpdatedAt(),
		"display_amount_min":   b.GetDisplayAmountMin(),
		"display_amount_max":   b.GetDisplayAmountMax(),
		"display_currency":     b.GetDisplayCurrency(),
		"stages":               []interface{}{},
		"final_audit_quals":    []interface{}{},
		"award_certs":          []interface{}{},
		"category_tips":        "",
		"pipeline_id":          pipelineID,
		"pipeline_gpath":       pipelineGpath,
		"membership_id":        membershipID,
		"membership_gpath":     "",
		"bundle_item_types":    itemTypes,
		"is_pipeline_bundle":   pipelineGpath != "",
		"is_membership_bundle": membershipID != "",
		"thumbnail_url":        h.bundleThumbnailURL(ctx, b.GetBundleUlid()),
	}

	if state != nil && state.candidateID != "" {
		eligibilityResp, err := h.Mall.CheckBundleEligibility(ctx, &mallpb.CheckBundleEligibilityRequest{
			CandidateUlid: state.candidateID,
			BundleCcUlid:  b.GetBundleUlid(),
		})
		if err != nil {
			slog.Warn("Failed to enrich bundle eligibility", "error", err, "candidate_id", state.candidateID, "bundle_id", b.GetBundleUlid())
			eligibility = unavailableBundleEligibility("eligibility unavailable")
		} else {
			eligibility = eligibilityFromBundle(eligibilityResp)
		}
	}

	if pipelineGpath != "" {
		pipeline, err := h.Gcc.GetPipelineDetail(ctx, &gccpb.GetPipelineDetailRequest{
			Query: &gccpb.GetPipelineDetailRequest_PipelineGpath{PipelineGpath: pipelineGpath},
		})
		if err == nil && pipeline != nil {
			pipelineID = pipeline.GetPipelineUlid()
			m["pipeline_id"] = pipelineID
			pipeline = h.localizedPipeline(ctx, pipeline, locale)
			if purchasedPipelineID := ownedPipelineID(state, pipeline); purchasedPipelineID != "" {
				m["owned_pipeline_id"] = purchasedPipelineID
			}
			m["pipeline_status"] = pipeline.GetStatus()
			m["pipeline_is_active"] = isActivePipelineStatus(pipeline.GetStatus())
			m["stages"] = toStages(pipeline.GetStages())
			m["final_audit_quals"] = toQualificationRequirements(pipeline.GetFinalAuditQuals())
			m["award_certs"] = toCertificateAwards(pipeline.GetAwardCerts())
			m["category_tips"] = pipeline.GetCategoryTips()
		} else {
			m["pipeline_is_active"] = false
		}
	}
	if membershipID != "" && h.Gmbr != nil {
		membership, err := h.Gmbr.GetMembership(ctx, &gmbrpb.GetMembershipRequest{
			MembershipUlid: membershipID,
		})
		if err == nil && membership != nil {
			membership = h.localizedMembership(ctx, membership, locale)
			membershipGpath = addMembershipBundleMetadata(m, membership)
			if m["category_tips"] == "" {
				m["category_tips"] = membership.GetName()
			}
		} else if err != nil {
			slog.Warn("Failed to enrich membership bundle", "error", err, "membership_id", membershipID, "bundle_id", b.GetBundleUlid())
		}
		if activeMembership := h.resolveActiveMembership(ctx, state, membershipID, membershipGpath); activeMembership != nil {
			m["active_membership"] = activeMembership
		}
	}
	purchaseState := h.bundlePurchaseState(ctx, state, b.GetBundleUlid(), b.GetBundleGpath(), pipelineID, eligibility)
	m["eligibility"] = purchaseState.Eligibility
	m["purchase_state"] = purchaseState
	if purchaseState.ActiveOrder != nil {
		m["active_order"] = purchaseState.ActiveOrder
	}
	if purchaseState.PaymentPreview != nil {
		m["payment_preview"] = purchaseState.PaymentPreview
	}
	if purchaseState.ExemptionOptions != nil {
		m["exemption_options"] = purchaseState.ExemptionOptions
	}
	return m
}

// GetBundleThumbnailURL GET /api/mall/bundles/{bundleId}/thumbnail-url
func (h *Handler) GetBundleThumbnailURL(w http.ResponseWriter, r *http.Request) {
	bundleId := strings.TrimSpace(chi.URLParam(r, "bundleId"))
	if !requireRequestField(w, bundleId, "bundle_id") {
		return
	}
	resp, err := h.Mall.GetBundleThumbnailURL(r.Context(), &mallpb.GetBundleThumbnailURLRequest{
		BundleUlid: bundleId,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]string{
		"url": resp.GetPublicUrl(),
	})
}

// CreateBundleOrder POST /api/mall/bundles/{bundleId}/purchase
func (h *Handler) CreateBundleOrder(w http.ResponseWriter, r *http.Request) {
	candidateID := CandidateID(r)
	bundleId := strings.TrimSpace(chi.URLParam(r, "bundleId"))
	if !requireRequestField(w, bundleId, "bundle_id") {
		return
	}

	var req CreateBundleOrderReq
	if err := ReadJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body: "+err.Error())
		return
	}
	bundleOrderID := strings.TrimSpace(req.BundleOrderUlid)
	if bundleOrderID == "" {
		bundleOrderID = ulid.Make().String()
	}

	resp, err := h.Mall.CreateBundleOrder(r.Context(), &mallpb.CreateBundleOrderRequest{
		CandidateUlid:          candidateID,
		BundleCcUlid:           bundleId,
		PaymentMode:            req.PaymentMode,
		SelectedExemptionsJson: req.SelectedExemptionsJson,
		BundleOrderUlid:        bundleOrderID,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}

	WriteJSON(w, http.StatusCreated, resp)
}

func toPipelineConfig(p *gccpb.PipelineConfig) PipelineConfig {
	if p == nil {
		return PipelineConfig{}
	}
	return PipelineConfig{
		PipelineUlid:          p.GetPipelineUlid(),
		PipelineGuid:          "",
		Version:               p.GetVersion(),
		Name:                  p.GetName(),
		Description:           p.GetDescription(),
		CategoryTips:          p.GetCategoryTips(),
		ThumbnailObjectKey:    p.GetThumbnailObjectKey(),
		ThumbnailFileHash:     p.GetThumbnailFileHash(),
		UnlockStripeProductId: "",
		UnlockStripePriceId:   "",
		PrerequisiteQuals:     toQualificationRequirements(p.GetPrerequisiteQuals()),
		FinalAuditQuals:       toQualificationRequirements(p.GetFinalAuditQuals()),
		AwardCerts:            toCertificateAwards(p.GetAwardCerts()),
		Stages:                toStages(p.GetStages()),
		Status:                p.GetStatus(),
		IsCurrent:             p.GetIsCurrent(),
		CreatedAt:             p.GetCreatedAt(),
		HasCertificate:        len(p.GetAwardCerts()) > 0,
	}
}

func pipelineSummaryToConfig(p *gccpb.PipelineSummary) *gccpb.PipelineConfig {
	if p == nil {
		return nil
	}
	return &gccpb.PipelineConfig{
		PipelineUlid:       p.GetPipelineUlid(),
		Version:            p.GetVersion(),
		Name:               p.GetName(),
		Description:        p.GetDescription(),
		Status:             p.GetStatus(),
		IsCurrent:          p.GetIsCurrent(),
		CreatedAt:          p.GetCreatedAt(),
		CategoryTips:       p.GetCategoryTips(),
		ThumbnailObjectKey: p.GetThumbnailObjectKey(),
		ThumbnailFileHash:  p.GetThumbnailFileHash(),
	}
}

func toQualificationRequirements(quals []*gccpb.QualificationRequirement) []Qualification {
	if quals == nil {
		return nil
	}

	out := make([]Qualification, 0, len(quals))
	for _, qual := range quals {
		out = append(out, Qualification{
			QualUlid: qual.GetQualUlid(),
			NameHint: qual.GetNameHint(),
		})
	}
	return out
}

func toCertificateAwards(certs []*gccpb.CertificateAward) []CertificateAward {
	if certs == nil {
		return nil
	}

	out := make([]CertificateAward, 0, len(certs))
	for _, cert := range certs {
		out = append(out, CertificateAward{
			QualUlid:        cert.GetQualUlid(),
			PdfTemplateUlid: cert.GetPdfTemplateUlid(),
			NameHint:        cert.GetNameHint(),
		})
	}
	return out
}

func toStages(stages []*gccpb.StageConfig) []StageConfig {
	if stages == nil {
		return nil
	}

	out := make([]StageConfig, 0, len(stages))
	for _, stage := range stages {
		out = append(out, StageConfig{
			StageUlid: stage.GetStageUlid(),
			Name:      stage.GetName(),
			SortOrder: stage.GetSortOrder(),
			Units:     toUnits(stage.GetUnits()),
		})
	}
	return out
}

func toUnits(units []*gccpb.UnitConfig) []UnitConfig {
	if units == nil {
		return nil
	}

	out := make([]UnitConfig, 0, len(units))
	for _, unit := range units {
		out = append(out, UnitConfig{
			UnitUlid:                 unit.GetUnitUlid(),
			Name:                     unit.GetName(),
			ExemptionQuals:           unit.GetExemptionQuals(),
			AllowExemption:           unit.GetAllowExemption(),
			AllowRetake:              true,
			StripeProductId:          "",
			StripePriceId:            "",
			ExemptionStripeProductId: "",
			ExemptionStripePriceId:   "",
			RetakeStripeProductId:    "",
			RetakeStripePriceId:      "",
			GlmsCourseGpath:          unit.GetGlmsCourseGpath(),
			Program:                  unit.GetProgram(),
			ExamUlid:                 unit.GetExamUlid(),
			ExamDeliveryMode:         int32(unit.GetExamDeliveryMode()),
			FormCode:                 unit.GetFormCode(),
		})
	}
	return out
}

func buildPipelineNextStep(runtime *gprogpb.GetPipelineDetailRsp, config *gccpb.PipelineConfig, instance *gprogpb.PipelineSummary) PipelineNextStep {
	out := PipelineNextStep{}
	if instance != nil {
		out.PipelineStatus = instance.GetStatus().String()
	}
	issuesCertificate := pipelineIssuesCertificate(config)
	if out.PipelineStatus == gprogpb.PipelineStatus_PIPELINE_STATUS_WAIT_FINAL_ELIG.String() {
		fillFinalEligibilityNextStep(&out, issuesCertificate)
		return out
	}
	if out.PipelineStatus == gprogpb.PipelineStatus_PIPELINE_STATUS_ISSUING_CERT.String() {
		fillIssuingCertificateNextStep(&out)
		return out
	}
	if out.PipelineStatus == gprogpb.PipelineStatus_PIPELINE_STATUS_COMPLETED.String() {
		fillCompletedPipelineNextStep(&out, issuesCertificate)
		return out
	}
	if config == nil {
		return out
	}

	if runtime == nil || runtime.GetPipeline() == nil {
		firstUnit := firstConfigUnit(config)
		if firstUnit == nil {
			fillCompletedPipelineNextStep(&out, issuesCertificate)
			return out
		}
		fillNextStepFromUnit(&out, nil, firstUnit, "", "")
		if firstUnit.GetGlmsCourseGpath() == "" {
			out.Action = "signup_exam"
			out.Message = "go to exams and sign up"
		}
		return out
	}

	stageDetails := runtime.GetStages()
	if len(stageDetails) > 0 {
		firstUnit := firstConfigUnit(config)
		for _, stage := range stageDetails {
			if stage == nil || stage.GetStage() == nil {
				continue
			}
			if stage.GetStage().GetStatus() == gprog.StageStatus_STAGE_STATUS_WAIT_CANDIDATE {
				out.StageCcUlid = stage.GetStage().GetStageCcUlid()
				if firstUnit != nil {
					fillNextStepFromUnit(&out, stage, firstUnit, stageConfigNameByID(config, stage.GetStage().GetStageCcUlid()), runtimeCourseIDForConfigUnit(stage, firstUnit))
				} else {
					out.StageUlid = stage.GetStage().GetStageUlid()
					out.StageName = stageConfigNameByID(config, stage.GetStage().GetStageCcUlid())
				}
				out.Action = "wait_candidate"
				out.Message = "stage is waiting for candidate action"
				out.Status = gprog.CourseUnitStatus_COURSE_UNIT_STATUS_UNSPECIFIED.String()
				return out
			}
		}
	}
	if len(stageDetails) == 0 {
		firstUnit := firstConfigUnit(config)
		if firstUnit == nil {
			fillCompletedPipelineNextStep(&out, issuesCertificate)
			return out
		}
		fillNextStepFromUnit(&out, nil, firstUnit, "", "")
		if firstUnit.GetGlmsCourseGpath() == "" {
			out.Action = "signup_exam"
			out.Message = "go to exams and sign up"
		}
		return out
	}

	currentStageUlid := ""
	if runtime.GetPipeline() != nil {
		currentStageUlid = strings.TrimSpace(runtime.GetPipeline().GetCurrentStageUlid())
		out.PipelineStatus = runtime.GetPipeline().GetStatus().String()
		if out.PipelineStatus == gprogpb.PipelineStatus_PIPELINE_STATUS_WAIT_FINAL_ELIG.String() {
			fillFinalEligibilityNextStep(&out, issuesCertificate)
			return out
		}
	}

	pickStageUlidx := -1
	for idx, stage := range stageDetails {
		if stage == nil || stage.GetStage() == nil {
			continue
		}
		if currentStageUlid != "" && stage.GetStage().GetStageUlid() == currentStageUlid {
			pickStageUlidx = idx
			break
		}
	}
	if pickStageUlidx < 0 {
		pickStageUlidx = 0
	}

	pickStage := stageDetails[pickStageUlidx]
	pickUnit := pickNextRuntimeUnit(pickStage)
	if pickUnit == nil {
		for idx := pickStageUlidx + 1; idx < len(stageDetails); idx++ {
			pickUnit = pickNextRuntimeUnit(stageDetails[idx])
			if pickUnit != nil {
				pickStage = stageDetails[idx]
				break
			}
		}
	}

	if pickUnit == nil {
		if runtime.GetPipeline().GetStatus() == gprogpb.PipelineStatus_PIPELINE_STATUS_COMPLETED {
			fillCompletedPipelineNextStep(&out, issuesCertificate)
		} else if runtime.GetPipeline().GetStatus() == gprogpb.PipelineStatus_PIPELINE_STATUS_WAIT_FINAL_ELIG {
			fillFinalEligibilityNextStep(&out, issuesCertificate)
		} else {
			firstUnit := firstConfigUnit(config)
			if firstUnit != nil {
				fillNextStepFromUnit(&out, nil, firstUnit, "", "")
			}
			out.Action = "signup_exam"
			out.Message = "go to exams and sign up"
		}
		return out
	}

	fillNextStepFromUnit(&out, pickStage, configUnitByID(config, pickUnit.GetCourseUnitCcUlid()), stageConfigNameByID(config, pickStage.GetStage().GetStageCcUlid()), pickUnit.GetGlmsCourseUlid())
	out.CourseUnitUlid = pickUnit.GetCourseUnitUlid()
	out.CourseUnitCcUlid = pickUnit.GetCourseUnitCcUlid()
	out.Status = pickUnit.GetStatus().String()
	switch pickUnit.GetStatus() {
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_WAITING_STUDY:
		out.Action = "continue_learning"
		out.Message = "continue learning this course"
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_WAITING_SIGNUP_EXAM:
		out.Action = "signup_exam"
		out.Message = "open exam page and sign up"
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_EXAM_OPEN:
		out.Action = "schedule_exam"
		out.Message = "schedule the exam"
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_EXAM_SCHEDULED:
		out.Action = "view_exam_schedule"
		out.Message = "view the scheduled exam"
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_EXAM_FAILED:
		if out.AllowRetake {
			out.Action = "apply_retake"
			out.Message = "apply for a retake"
		} else {
			out.Action = "view_exam_result"
			out.Message = "view the exam result"
		}
	case gprog.CourseUnitStatus_COURSE_UNIT_STATUS_COMPLETED:
		if runtime.GetPipeline().GetStatus() == gprogpb.PipelineStatus_PIPELINE_STATUS_COMPLETED {
			fillCompletedPipelineNextStep(&out, issuesCertificate)
		} else if runtime.GetPipeline().GetStatus() == gprogpb.PipelineStatus_PIPELINE_STATUS_WAIT_FINAL_ELIG {
			fillFinalEligibilityNextStep(&out, issuesCertificate)
		} else {
			out.Action = "signup_exam"
			out.Message = "go to exams and sign up"
		}
	default:
		out.Action = "continue_learning"
		out.Message = "continue learning this course"
	}

	return out
}

func pipelineIssuesCertificate(config *gccpb.PipelineConfig) bool {
	if config == nil {
		return false
	}
	return len(config.GetAwardCerts()) > 0
}

func fillCompletedPipelineNextStep(out *PipelineNextStep, issuesCertificate bool) {
	if out == nil {
		return
	}
	if issuesCertificate {
		out.Action = "view_certificate"
		out.Message = "view the certificate"
		return
	}
	out.Action = "completed"
	out.Message = "pipeline completed"
}

func fillIssuingCertificateNextStep(out *PipelineNextStep) {
	if out == nil {
		return
	}
	out.PipelineStatus = gprogpb.PipelineStatus_PIPELINE_STATUS_ISSUING_CERT.String()
	out.Action = "issuing_certificate"
	out.Message = "certificate is being issued"
}

func fillFinalEligibilityNextStep(out *PipelineNextStep, issuesCertificate bool) {
	out.PipelineStatus = gprogpb.PipelineStatus_PIPELINE_STATUS_WAIT_FINAL_ELIG.String()
	if issuesCertificate {
		out.Action = "final_qualification"
		out.Message = "submit final qualification materials"
		return
	}
	out.Action = "completed"
	out.Message = "pipeline completed"
}

func pickNextRuntimeUnit(stage *gprogpb.StageDetail) *gprogpb.CourseUnitSummary {
	if stage == nil {
		return nil
	}
	units := stage.GetCourseUnits()
	if len(units) == 0 {
		return nil
	}
	for _, unit := range units {
		if unit == nil {
			continue
		}
		if unit.GetStatus() != gprog.CourseUnitStatus_COURSE_UNIT_STATUS_COMPLETED {
			return unit
		}
	}
	return nil
}

func fillNextStepFromUnit(out *PipelineNextStep, stage *gprogpb.StageDetail, unit *gccpb.UnitConfig, stageName string, courseUlid string) {
	if out == nil || unit == nil {
		return
	}
	out.CourseUnitUlid = unit.GetUnitUlid()
	out.CourseUlid = strings.TrimSpace(courseUlid)
	out.AllowRetake = unit.GetExamUlid() != ""
	out.AllowExemption = unit.GetAllowExemption()
	out.Program = unit.GetProgram()
	out.ExamUlid = unit.GetExamUlid()
	out.FormCode = unit.GetFormCode()
	if stage != nil && stage.GetStage() != nil {
		out.StageUlid = stage.GetStage().GetStageUlid()
		out.StageCcUlid = stage.GetStage().GetStageCcUlid()
		out.StageName = stageName
	}
}

func runtimeCourseIDForConfigUnit(stage *gprogpb.StageDetail, unit *gccpb.UnitConfig) string {
	if stage == nil || unit == nil {
		return ""
	}
	for _, runtimeUnit := range stage.GetCourseUnits() {
		if runtimeUnit != nil && runtimeUnit.GetCourseUnitCcUlid() == unit.GetUnitUlid() {
			return runtimeUnit.GetGlmsCourseUlid()
		}
	}
	return ""
}

func stageConfigNameByID(config *gccpb.PipelineConfig, stageID string) string {
	if config == nil {
		return ""
	}
	stageID = strings.TrimSpace(stageID)
	if stageID == "" {
		return ""
	}
	for _, stage := range config.GetStages() {
		if stage == nil {
			continue
		}
		if strings.TrimSpace(stage.GetStageUlid()) == stageID {
			return strings.TrimSpace(stage.GetName())
		}
	}
	return ""
}

func firstConfigUnit(config *gccpb.PipelineConfig) *gccpb.UnitConfig {
	if config == nil {
		return nil
	}
	for _, stage := range config.GetStages() {
		if stage == nil {
			continue
		}
		for _, unit := range stage.GetUnits() {
			if unit != nil && strings.TrimSpace(unit.GetUnitUlid()) != "" {
				return unit
			}
		}
	}
	return nil
}

func configUnitByID(config *gccpb.PipelineConfig, unitID string) *gccpb.UnitConfig {
	if config == nil {
		return nil
	}
	for _, stage := range config.GetStages() {
		if stage == nil {
			continue
		}
		for _, unit := range stage.GetUnits() {
			if unit == nil {
				continue
			}
			if unit.GetUnitUlid() == unitID {
				return unit
			}
		}
	}
	return nil
}

func compactStrings(values []string) []string {
	out := make([]string, 0, len(values))
	seen := map[string]bool{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

// PreviewPayment POST /api/mall/payments/preview
func (h *Handler) PreviewPayment(w http.ResponseWriter, r *http.Request) {
	candidateID := CandidateID(r)
	var req PreviewPaymentReq
	if err := ReadJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body: "+err.Error())
		return
	}
	req.BizType = normalizePaymentBizType(req.BizType)
	req.BizRefUlid = strings.TrimSpace(req.BizRefUlid)
	if !requireRequestField(w, req.BizType, "biz_type") || !requireRequestField(w, req.BizRefUlid, "biz_ref_ulid") {
		return
	}
	if err := h.verifyCandidatePaymentBizRef(r.Context(), candidateID, req.BizType, req.BizRefUlid); err != nil {
		writeCandidateAccessError(w, err)
		return
	}

	resp, err := h.Mall.PreviewPayment(r.Context(), &mallpb.PreviewPaymentRequest{
		CandidateUlid: candidateID,
		BizType:       req.BizType,
		BizRefUlid:    req.BizRefUlid,
		PromoCodes:    req.PromoCodes,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	if resp == nil {
		WriteError(w, http.StatusBadGateway, ErrorCode("UPSTREAM_RESPONSE_INVALID"), "missing payment preview response")
		return
	}
	WriteJSON(w, http.StatusOK, toBundlePaymentPreviewSummary(resp))
}

// InitiatePayment POST /api/mall/payments/initiate
func (h *Handler) InitiatePayment(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	candidateID := CandidateID(r)
	var req InitiatePaymentReq
	if err := ReadJSON(r, &req); err != nil {
		WriteError(w, http.StatusBadRequest, ErrInvalidRequest, "invalid body: "+err.Error())
		return
	}
	req.BizType = normalizePaymentBizType(req.BizType)
	req.BizRefUlid = strings.TrimSpace(req.BizRefUlid)
	if !requireRequestField(w, req.BizType, "biz_type") || !requireRequestField(w, req.BizRefUlid, "biz_ref_ulid") {
		return
	}
	if err := h.verifyCandidatePaymentBizRef(r.Context(), candidateID, req.BizType, req.BizRefUlid); err != nil {
		writeCandidateAccessError(w, err)
		return
	}

	resp, err := h.Mall.InitiatePayment(r.Context(), &mallpb.InitiatePaymentRequest{
		BizType:           req.BizType,
		BizRefUlid:        req.BizRefUlid,
		AcceptedBillToken: req.AcceptedBillToken,
		PromoCodes:        req.PromoCodes,
	})
	if err != nil {
		HandleGrpcError(w, err)
		return
	}
	out, err := billingPaymentResponse(resp)
	if err != nil {
		WriteError(w, http.StatusBadGateway, ErrorCode("UPSTREAM_RESPONSE_INVALID"), err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, out)
}
