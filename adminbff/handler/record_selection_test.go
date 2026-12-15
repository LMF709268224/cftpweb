package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	gccpb "github.com/afnandelfin620-star/cftptest/cftp/gcc"
	gexampb "github.com/afnandelfin620-star/cftptest/cftp/gexam"
	gprogpb "github.com/afnandelfin620-star/cftptest/cftp/gprog"
	"google.golang.org/grpc"
)

type selectionCatalogClient struct {
	gccpb.CCServiceClient
	missing bool
}

func (s selectionCatalogClient) ListPipelinesAdmin(context.Context, *gccpb.ListPipelinesAdminRequest, ...grpc.CallOption) (*gccpb.ListPipelinesResponse, error) {
	if s.missing {
		return nil, nil
	}
	return &gccpb.ListPipelinesResponse{}, nil
}

type selectionStageClient struct {
	gprogpb.ProgServiceClient
	missing bool
}

func (s selectionStageClient) ListStages(context.Context, *gprogpb.ListStagesReq, ...grpc.CallOption) (*gprogpb.ListStagesRsp, error) {
	if s.missing {
		return nil, nil
	}
	return &gprogpb.ListStagesRsp{}, nil
}

type selectionExamClient struct {
	gexampb.GExamServiceClient
	missing bool
}

func (s selectionExamClient) ListExams(context.Context, *gexampb.ListExamsRequest, ...grpc.CallOption) (*gexampb.ListExamsResponse, error) {
	if s.missing {
		return nil, nil
	}
	return &gexampb.ListExamsResponse{}, nil
}

func (s selectionExamClient) GetExamCount(context.Context, *gexampb.GetExamCountRequest, ...grpc.CallOption) (*gexampb.GetExamCountResponse, error) {
	return &gexampb.GetExamCountResponse{}, nil
}

func TestSelectionListsDistinguishEmptyPagesFromMissingResponses(t *testing.T) {
	for _, missing := range []bool{false, true} {
		h := &Handler{Gcc: selectionCatalogClient{missing: missing}, Gprog: selectionStageClient{missing: missing}, Gexam: selectionExamClient{missing: missing}}
		for _, tc := range []struct {
			key  string
			call http.HandlerFunc
		}{
			{"pipelines", h.ListPipelines}, {"stages", h.ListProgStages}, {"exams", h.ListAdminExams},
		} {
			recorder := httptest.NewRecorder()
			tc.call(recorder, httptest.NewRequest(http.MethodGet, "/?pipeline_ulid=selected", nil))
			if missing {
				if recorder.Code != http.StatusBadGateway {
					t.Fatalf("%s: missing response returned %d", tc.key, recorder.Code)
				}
				continue
			}
			var response struct {
				Data map[string]interface{} `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			rows, ok := response.Data[tc.key].([]interface{})
			if recorder.Code != http.StatusOK || !ok || len(rows) != 0 || response.Data["has_more"] != false || response.Data["next_cursor"] != "" {
				t.Fatalf("%s: empty page lost explicit metadata: %s", tc.key, recorder.Body.String())
			}
		}
	}
}
