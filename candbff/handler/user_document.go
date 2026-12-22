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
			for _, char := range value {
				if !((char >= '0' && char <= '9') || (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z')) {
					return ErrIDCardLast4Invalid
				}
			}
		}
	}
	return ""
}
