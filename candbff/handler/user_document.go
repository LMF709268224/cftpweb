package handler

import "github.com/casdoor/casdoor-go-sdk/casdoorsdk"

const userPropIDCardLast4 = "idCardLast4"

// Validate only changed fields, as required by Casdoor's identity contract.
// Nil input preserves a stored value; an explicit empty string requests clearing it.
func validateIdentityDocumentUpdate(input UserProfileInput, user *casdoorsdk.User) ErrorCode {
	if input.IDCardType != nil && *input.IDCardType != user.IdCardType {
		switch *input.IDCardType {
		case "", "passport", "id_card":
		default:
			return ErrIdentityTypeInvalid
		}
	}
	if input.IDCardLast4 != nil && *input.IDCardLast4 != user.Properties[userPropIDCardLast4] {
		value := *input.IDCardLast4
		if value != "" {
			if len(value) != 4 {
				return ErrIDCardLast4Invalid
			}
			for _, digit := range value {
				if digit < '0' || digit > '9' {
					return ErrIDCardLast4Invalid
				}
			}
		}
	}
	return ""
}

func casdoorIdentityError(err error) ErrorCode {
	if err == nil {
		return ""
	}
	// These messages are defined in Casdoor's identity-registration contract implementation.
	switch err.Error() {
	case "Please select a configured identity type", "请选择已配置的证件类型":
		return ErrIdentityTypeInvalid
	case "Identity type cannot be empty", "证件类型不能为空":
		return ErrIdentityTypeRequired
	case "Last 4 digits of ID must contain exactly 4 digits", "证件号码后四位必须为 4 位数字":
		return ErrIDCardLast4Invalid
	case "Last 4 digits of ID cannot be empty", "证件号码后四位不能为空":
		return ErrIDCardLast4Required
	}
	return ""
}
