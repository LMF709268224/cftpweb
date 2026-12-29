package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"testing"

	"candbff/apierrors"

	gccpb "github.com/afnandelfin620-star/cftptest/cftp/gcc"
	gexampb "github.com/afnandelfin620-star/cftptest/cftp/gexam"
	mallpb "github.com/afnandelfin620-star/cftptest/cftp/gmall"
	gprogpb "github.com/afnandelfin620-star/cftptest/cftp/gprog"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type schedulingProgClient struct {
	gprogpb.ProgServiceClient
	request *gprogpb.GetURLRequest
}

func (s *schedulingProgClient) GetExamURL(_ context.Context, req *gprogpb.GetURLRequest, _ ...grpc.CallOption) (*gprogpb.URLResponse, error) {
	s.request = req
	return &gprogpb.URLResponse{Url: "https://scheduler.example.test"}, nil
}

func TestSchedulingAlwaysUsesOwnedExamContextAndGprog(t *testing.T) {
	for _, tc := range []struct {
		query string
		want  gprogpb.ExamURLType
	}{
		{"schd", gprogpb.ExamURLType_OFFLINE_SCHED},
		{"proctorsch", gprogpb.ExamURLType_ONLINE_SCHED},
		{"reschd", gprogpb.ExamURLType_OFFLINE_RESCH},
		{"proctorresch", gprogpb.ExamURLType_ONLINE_RESCH},
		{"cancel", gprogpb.ExamURLType_CANCEL},
	} {
		t.Run(tc.query, func(t *testing.T) {
			examClient := &runtimeExamClientStub{detail: &gexampb.ExamDetail{ExamUlid: "exam", CandidateUlid: "candidate", PipelineUlid: "pipeline", CourseUnitUlid: "unit"}}
			progClient := &schedulingProgClient{}
			h := &Handler{Gexam: examClient, Gprog: progClient}
			r := newCandidateHandlerRequest("GET", "/api/exams/exam/schedule-url?url_type="+tc.query, "", "candidate", map[string]string{"examId": "exam"})
			w := httptest.NewRecorder()
			h.GetScheduleURL(w, r)
			if w.Code != 200 {
				t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
			}
			req := progClient.request
			if req == nil || req.GetUrlType() != tc.want || req.GetPipelineUlid() != "pipeline" || req.GetCourseUlid() != "unit" || req.GetCandidateUlid() != "candidate" || req.GetTermUrlBase() == "" {
				t.Fatalf("incorrect context: %+v", req)
			}
		})
	}
}

func TestSchedulingUnavailableContextDoesNotRequestURL(t *testing.T) {
	h := &Handler{Gexam: &runtimeExamClientStub{detail: &gexampb.ExamDetail{ExamUlid: "exam", CandidateUlid: "candidate"}}}
	r := newCandidateHandlerRequest("GET", "/api/exams/exam/schedule-url?url_type=schd", "", "candidate", map[string]string{"examId": "exam"})
	w := httptest.NewRecorder()
	h.GetScheduleURL(w, r)
	assertHandlerAPIError(t, w, 502, ErrServiceUnavailable)
}

type deliveryConfigClient struct {
	gccpb.CCServiceClient
	response    *gccpb.UnitConfig
	err         error
	requestedID string
}

type deliveryExamListClient struct{ runtimeExamClientStub }

func (s *deliveryExamListClient) ListExams(context.Context, *gexampb.ListExamsRequest, ...grpc.CallOption) (*gexampb.ListExamsResponse, error) {
	return &gexampb.ListExamsResponse{Exams: []*gexampb.ExamInfo{{ExamUlid: "exam", ExamStatus: "SCHEDULED", DeliveryMode: "BrickAndMortar", SiteName: "Singapore Centre", LastTermurlType: "proctorsch"}}}, nil
}

func (s *deliveryExamListClient) GetExamCount(context.Context, *gexampb.GetExamCountRequest, ...grpc.CallOption) (*gexampb.GetExamCountResponse, error) {
	return &gexampb.GetExamCountResponse{Count: 1}, nil
}

type deliveryMallClient struct{ mallpb.MallServiceClient }

func (s *deliveryMallClient) ListPipelineOrders(context.Context, *mallpb.ListPipelineOrdersRequest, ...grpc.CallOption) (*mallpb.ListPipelineOrdersResponse, error) {
	return &mallpb.ListPipelineOrdersResponse{}, nil
}

func TestListExamsExposesConfigurationAndActualDeliverySeparately(t *testing.T) {
	for _, mode := range []int32{0, 1, 2, 3} {
		config := &deliveryConfigClient{response: &gccpb.UnitConfig{ExamDeliveryMode: gccpb.ExamDeliveryMode(mode)}}
		h := &Handler{
			Gcc:   config,
			Gexam: &deliveryExamListClient{runtimeExamClientStub{detail: &gexampb.ExamDetail{ExamUlid: "exam", CourseUnitUlid: "runtime-unit"}}},
			Gprog: &retakeProgClientStub{detailResp: &gprogpb.GetCourseUnitDetailRsp{CourseUnitCcUlid: "config-unit"}},
			Mall:  &deliveryMallClient{},
		}
		r := newCandidateHandlerRequest("GET", "/api/exams", "", "candidate", nil)
		w := httptest.NewRecorder()
		h.ListExams(w, r)
		var body struct {
			Data ListExamsRsp `json:"data"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || len(body.Data.Exams) != 1 {
			t.Fatalf("unexpected response: %s", w.Body.String())
		}
		item := body.Data.Exams[0]
		if item.ExamDeliveryMode == nil || *item.ExamDeliveryMode != mode || item.DeliveryMode != "BrickAndMortar" || item.LastTermurlType != "proctorsch" || item.SiteName != "Singapore Centre" || config.requestedID != "config-unit" {
			t.Fatalf("lost delivery fields: %+v", item)
		}
		config.err = apierrors.Wrap("gcc", "GetUnitDetail", status.Error(codes.NotFound, `unit "config-unit" not found`))
		w = httptest.NewRecorder()
		h.ListExams(w, r)
		assertHandlerAPIError(t, w, 404, "GCC_40134")
	}
}

func (s *deliveryConfigClient) GetUnitDetail(_ context.Context, req *gccpb.GetUnitDetailRequest, _ ...grpc.CallOption) (*gccpb.UnitConfig, error) {
	s.requestedID = req.GetUnitUlid()
	return s.response, s.err
}

func TestExamDeliveryConfigurationPreservesZeroUnknownAndUnavailable(t *testing.T) {
	for _, mode := range []int32{0, 1, 2, 3, 99} {
		cfg := &gccpb.UnitConfig{ExamDeliveryMode: gccpb.ExamDeliveryMode(mode)}
		client := &deliveryConfigClient{response: cfg}
		got, err := (&Handler{Gcc: client}).examDeliveryMode(context.Background(), "unit-config")
		if err != nil || got == nil || *got != mode || client.requestedID != "unit-config" {
			t.Fatalf("mode=%d got=%v err=%v", mode, got, err)
		}
		mapped := toUnits([]*gccpb.UnitConfig{cfg})
		if mapped[0].ExamDeliveryMode != mode {
			t.Fatalf("runtime mode lost: %+v", mapped)
		}
		data, _ := json.Marshal(ExamListItem{ExamDeliveryMode: got})
		var fields map[string]any
		if err := json.Unmarshal(data, &fields); err != nil || fields["exam_delivery_mode"] != float64(mode) {
			t.Fatalf("mode absent: %s", data)
		}
	}
	for _, upstreamErr := range []error{nil, errors.New("unavailable")} {
		got, err := (&Handler{Gcc: &deliveryConfigClient{err: upstreamErr}}).examDeliveryMode(context.Background(), "unit")
		if got != nil || err == nil {
			t.Fatalf("missing config became a mode: %v %v", got, err)
		}
	}
	data, _ := json.Marshal(ExamListItem{})
	var fields map[string]any
	_ = json.Unmarshal(data, &fields)
	mode, exists := fields["exam_delivery_mode"]
	if !exists || mode != nil {
		t.Fatalf("unavailable mode must be explicit null: %s", data)
	}
}
