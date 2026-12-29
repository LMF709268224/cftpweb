package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	mallpb "github.com/afnandelfin620-star/cftptest/cftp/gmall"
	"google.golang.org/grpc"
)

type billingMallStub struct {
	mallpb.MallServiceClient
	owner          string
	initRequest    *mallpb.InitiatePaymentRequest
	previewRequest *mallpb.PreviewPaymentRequest
}

func (s *billingMallStub) GetBundleOrderSummary(context.Context, *mallpb.GetBundleOrderSummaryRequest, ...grpc.CallOption) (*mallpb.GetBundleOrderSummaryResponse, error) {
	return &mallpb.GetBundleOrderSummaryResponse{Found: true, Summary: &mallpb.BundleOrderSummary{BundleOrderUlid: "biz-1", CandidateUlid: s.owner}}, nil
}
func (s *billingMallStub) InitiatePayment(_ context.Context, req *mallpb.InitiatePaymentRequest, _ ...grpc.CallOption) (*mallpb.InitiatePaymentResponse, error) {
	s.initRequest = req
	return &mallpb.InitiatePaymentResponse{PayOrderUlid: "pay-1", NextAction: mallpb.BillingAction_BILLING_ACTION_PROCESSING}, nil
}
func (s *billingMallStub) PreviewPayment(_ context.Context, req *mallpb.PreviewPaymentRequest, _ ...grpc.CallOption) (*mallpb.PreviewPaymentResponse, error) {
	s.previewRequest = req
	return &mallpb.PreviewPaymentResponse{QuoteToken: "opaque-quote", Currency: "usd", CanCheckout: true}, nil
}
func TestBillingHTTPPreservesOrderedCodesAndOpaqueTokenAndOwnership(t *testing.T) {
	for _, owner := range []string{"candidate-1", "other-candidate"} {
		client := &billingMallStub{owner: owner}
		h := &Handler{Mall: client}
		body := `{"biz_type":"BUNDLE_PURCHASE","biz_ref_ulid":"biz-1","promo_codes":["SECOND","FIRST"],"accepted_bill_token":"opaque+ /token=="}`
		r := newCandidateHandlerRequest(http.MethodPost, "/api/mall/payments/initiate", body, "candidate-1", nil)
		w := httptest.NewRecorder()
		h.InitiatePayment(w, r)
		if owner != "candidate-1" {
			if w.Code != http.StatusNotFound || client.initRequest != nil {
				t.Fatal("another candidate's order reached billing")
			}
			continue
		}
		if w.Code != http.StatusOK || client.initRequest == nil {
			t.Fatalf("billing failed: %d %s", w.Code, w.Body.String())
		}
		if client.initRequest.GetAcceptedBillToken() != "opaque+ /token==" || !reflect.DeepEqual(client.initRequest.GetPromoCodes(), []string{"SECOND", "FIRST"}) {
			t.Fatal("token or code order changed")
		}
		r = newCandidateHandlerRequest(http.MethodPost, "/api/mall/payments/preview", `{"biz_type":"BUNDLE_PURCHASE","biz_ref_ulid":"biz-1","promo_codes":["SECOND","FIRST"]}`, "candidate-1", nil)
		w = httptest.NewRecorder()
		h.PreviewPayment(w, r)
		if w.Code != http.StatusOK || client.previewRequest.GetCandidateUlid() != "candidate-1" || !reflect.DeepEqual(client.previewRequest.GetPromoCodes(), []string{"SECOND", "FIRST"}) {
			t.Fatal("preview lost authenticated candidate or ordered codes")
		}
	}
}

func TestBillingWireActionsAndZeroAmounts(t *testing.T) {
	for _, action := range []mallpb.BillingAction{1, 2, 3, 4, 5} {
		t.Run(action.String(), func(t *testing.T) {
			resp := &mallpb.InitiatePaymentResponse{PayOrderUlid: "pay-order", NextAction: action,
				Bill: &mallpb.BillingBill{InvoiceId: "in_test", Currency: "usd", ReviewToken: "opaque-review", Lines: []*mallpb.BillingLine{{Description: "Membership", Quantity: 1}}, Discounts: []*mallpb.CouponDiscount{{Name: "Offer", Discount: 100}, {Name: "Offer", Discount: 200}}}}
			if action == 2 || action == 3 {
				resp.ClientSecret = "test-only-secret"
			}
			out, err := billingPaymentResponse(resp)
			if err != nil {
				t.Fatal(err)
			}
			encoded, err := json.Marshal(out)
			if err != nil {
				t.Fatal(err)
			}
			var decoded map[string]any
			if err := json.Unmarshal(encoded, &decoded); err != nil {
				t.Fatal(err)
			}
			if decoded["next_action"] != action.String() {
				t.Fatalf("action is not a full string enum: %s", encoded)
			}
			bill := decoded["bill"].(map[string]any)
			if bill["amount_due"] != float64(0) || bill["total"] != float64(0) || len(bill["discounts"].([]any)) != 2 {
				t.Fatalf("zero amounts or separate discounts lost: %s", encoded)
			}
			if _, exists := decoded["client_secret"]; exists != (action == 2 || action == 3) {
				t.Fatal("credential on wrong action")
			}
		})
	}
}

func TestBillingRejectsUnknownOrIncompleteResponse(t *testing.T) {
	for _, response := range []*mallpb.InitiatePaymentResponse{
		nil, {PayOrderUlid: "pay", NextAction: 0}, {PayOrderUlid: "pay", NextAction: 99},
		{PayOrderUlid: "pay", NextAction: 2}, {PayOrderUlid: "pay", NextAction: 3},
		{PayOrderUlid: "pay", NextAction: 1, Bill: &mallpb.BillingBill{InvoiceId: "in_test", Currency: "usd"}},
		{PayOrderUlid: "pay", NextAction: 4, ClientSecret: "unexpected"},
	} {
		if _, err := billingPaymentResponse(response); err == nil {
			t.Fatalf("accepted malformed action %v", response.GetNextAction())
		}
	}
}

func TestPreviewCarriesTokenAndExplicitEmptyLists(t *testing.T) {
	out := toBundlePaymentPreviewSummary(&mallpb.PreviewPaymentResponse{QuoteToken: "opaque-token", Currency: "usd", CanCheckout: false})
	data, _ := json.Marshal(out)
	var decoded map[string]any
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded["quote_token"] != "opaque-token" || decoded["can_checkout"] != false || decoded["total"] != float64(0) {
		t.Fatalf("preview contract lost: %s", data)
	}
	if _, ok := decoded["invalid"].([]any); !ok {
		t.Fatalf("invalid must be an explicit list: %s", data)
	}
}
