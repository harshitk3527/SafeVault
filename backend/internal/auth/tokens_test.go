package auth

import (
	"bytes"
	"errors"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
	"go.mongodb.org/mongo-driver/v2/bson"
)

func TestAccessTokenValidation(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	tokens := Tokens{Signing: bytes.Repeat([]byte{3}, 32), CSRFKey: bytes.Repeat([]byte{4}, 32), Issuer: "safevault-api", Audience: "safevault-api", AccessTTL: 5 * time.Minute, Clock: func() time.Time { return now }}
	session := database.Session{ID: uuid.NewString(), UserID: bson.NewObjectID(), Expires: now.Add(80 * time.Second)}
	raw, end, err := tokens.Issue(session)
	if err != nil || !end.Equal(session.Expires) {
		t.Fatalf("clamped token: %v, %v", end, err)
	}
	valid, err := tokens.Verify(raw)
	if err != nil || valid.Subject != session.UserID.Hex() || valid.SID != session.ID {
		t.Fatalf("verify: %v", err)
	}
	second, _, err := tokens.Issue(session)
	if err != nil || raw == second {
		t.Fatal("access tokens must have unique JWT IDs")
	}
	for _, tc := range []struct {
		name   string
		method jwt.SigningMethod
		key    any
		change func(*Claims)
	}{
		{"incorrect signature", jwt.SigningMethodHS256, bytes.Repeat([]byte{9}, 32), nil},
		{"wrong issuer", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.Issuer = "different" }},
		{"wrong audience", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.Audience = []string{"different"} }},
		{"missing issuance", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.IssuedAt = nil }},
		{"missing not-before", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.NotBefore = nil }},
		{"missing expiry", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.ExpiresAt = nil }},
		{"missing subject", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.Subject = "" }},
		{"missing session", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.SID = "" }},
		{"missing JWT ID", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.ID = "" }},
		{"future token", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.NotBefore = jwt.NewNumericDate(now.Add(time.Second)) }},
		{"excess lifetime", jwt.SigningMethodHS256, tokens.Signing, func(c *Claims) { c.ExpiresAt = jwt.NewNumericDate(now.Add(301 * time.Second)) }},
		{"alternate method", jwt.SigningMethodHS512, tokens.Signing, nil},
		{"unsigned", jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			claims := valid
			if tc.change != nil {
				tc.change(&claims)
			}
			token, e := jwt.NewWithClaims(tc.method, claims).SignedString(tc.key)
			if e != nil {
				t.Fatal(e)
			}
			if _, e = tokens.Verify(token); e == nil {
				t.Fatal("invalid JWT accepted")
			}
		})
	}
	now = end
	if _, err = tokens.Verify(raw); !errors.Is(err, ErrTokenExpired) {
		t.Fatalf("expired JWT: %v", err)
	}
}

func TestOpaqueAndCSRF(t *testing.T) {
	sample := make(map[string]bool)
	for range 100 {
		raw, err := Random()
		if err != nil || !ValidOpaque(raw) || sample[raw] || raw == Hash(raw) || Hash(raw) != Hash(string([]byte(raw))) {
			t.Fatal("invalid token generation or hashing")
		}
		sample[raw] = true
	}
	tokens := Tokens{CSRFKey: bytes.Repeat([]byte{2}, 32)}
	token := tokens.CSRF("one")
	if !tokens.CheckCSRF("one", token) || tokens.CheckCSRF("two", token) {
		t.Fatal("CSRF token must be bound to session")
	}
}
