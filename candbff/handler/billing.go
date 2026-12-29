package handler

import (
	"fmt"
	"strings"

	mallpb "github.com/afnandelfin620-star/cftptest/cftp/gmall"
)

type billingLine struct {
	PriceID     string `json:"price_id"`
	Description string `json:"description"`
	Quantity    int64  `json:"quantity"`
	Subtotal    int64  `json:"subtotal"`
	Discount    int64  `json:"discount"`
	Tax         int64  `json:"tax"`
}

type billingBill struct {
	InvoiceID   string                 `json:"invoice_id"`
	Currency    string                 `json:"currency"`
	AmountDue   int64                  `json:"amount_due"`
	Total       int64                  `json:"total"`
	Lines       []billingLine          `json:"lines"`
	Discounts   []bundleCouponDiscount `json:"discounts"`
	ReviewToken string                 `json:"review_token"`
}

type billingPayment struct {
	PayOrderULID string       `json:"pay_order_ulid"`
	Message      string       `json:"message"`
	Bill         *billingBill `json:"bill"`
	NextAction   string       `json:"next_action"`
	ClientSecret string       `json:"client_secret,omitempty"`
}

func billingPaymentResponse(resp *mallpb.InitiatePaymentResponse) (*billingPayment, error) {
	if resp == nil || strings.TrimSpace(resp.GetPayOrderUlid()) == "" {
		return nil, fmt.Errorf("billing response is missing payment order ID")
	}
	action := resp.GetNextAction()
	switch action {
	case mallpb.BillingAction_BILLING_ACTION_PAY, mallpb.BillingAction_BILLING_ACTION_SETUP:
		if resp.GetClientSecret() == "" {
			return nil, fmt.Errorf("billing action %s is missing credential", action)
		}
	case mallpb.BillingAction_BILLING_ACTION_REVIEW, mallpb.BillingAction_BILLING_ACTION_SETTLED, mallpb.BillingAction_BILLING_ACTION_PROCESSING:
		if resp.GetClientSecret() != "" {
			return nil, fmt.Errorf("billing action %s unexpectedly returned credential", action)
		}
	default:
		return nil, fmt.Errorf("unknown billing action %d for payment order %s", action, resp.GetPayOrderUlid())
	}
	out := &billingPayment{PayOrderULID: resp.GetPayOrderUlid(), Message: resp.GetMessage(), NextAction: action.String(), ClientSecret: resp.GetClientSecret()}
	bill := resp.GetBill()
	if bill == nil {
		if action == mallpb.BillingAction_BILLING_ACTION_PROCESSING {
			return out, nil
		}
		return nil, fmt.Errorf("billing response is missing bill")
	}
	if bill.GetCurrency() == "" || bill.GetInvoiceId() == "" || (action == mallpb.BillingAction_BILLING_ACTION_REVIEW && bill.GetReviewToken() == "") {
		return nil, fmt.Errorf("billing response has incomplete bill")
	}
	out.Bill = &billingBill{InvoiceID: bill.GetInvoiceId(), Currency: bill.GetCurrency(), AmountDue: bill.GetAmountDue(), Total: bill.GetTotal(), ReviewToken: bill.GetReviewToken(), Lines: []billingLine{}, Discounts: []bundleCouponDiscount{}}
	for _, line := range bill.GetLines() {
		if line == nil {
			return nil, fmt.Errorf("billing response contains empty line")
		}
		out.Bill.Lines = append(out.Bill.Lines, billingLine{line.GetPriceId(), line.GetDescription(), line.GetQuantity(), line.GetSubtotal(), line.GetDiscount(), line.GetTax()})
	}
	for _, discount := range bill.GetDiscounts() {
		if discount == nil {
			return nil, fmt.Errorf("billing response contains empty discount")
		}
		out.Bill.Discounts = append(out.Bill.Discounts, bundleCouponDiscount{Code: discount.GetCode(), Name: discount.GetName(), Discount: discount.GetDiscount()})
	}
	return out, nil
}
