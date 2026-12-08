package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"go.mongodb.org/mongo-driver/v2/bson"

	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

var ErrToken = errors.New("invalid access token")
var ErrTokenExpired = errors.New("access token expired")

type Claims struct {
	SID string `json:"sid"`
	jwt.RegisteredClaims
}
type Tokens struct {
	Signing, CSRFKey []byte
	Issuer, Audience string
	AccessTTL        time.Duration
	Clock            func() time.Time
}

func Random() (string, error) {
	b := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func ValidOpaque(value string) bool {
	if len(value) != 43 {
		return false
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(value)
	return err == nil && len(data) == 32
}
func Hash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
func (t Tokens) CSRF(sid string) string {
	mac := hmac.New(sha256.New, t.CSRFKey)
	mac.Write([]byte("safevault-csrf-v1\x00" + sid))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}
func (t Tokens) CheckCSRF(sid, token string) bool {
	return ValidOpaque(token) && hmac.Equal([]byte(t.CSRF(sid)), []byte(token))
}

func Deadline(at time.Time, ttl time.Duration, absolute time.Time) time.Time {
	end := at.Add(ttl)
	if absolute.Before(end) {
		return absolute
	}
	return end
}
func ValidUUID(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id != uuid.Nil && id.String() == s && id.Variant() == uuid.RFC4122
}
func (t Tokens) Issue(s database.Session) (string, time.Time, error) {
	at := t.Clock().UTC().Truncate(time.Second)
	exp := Deadline(at, t.AccessTTL, s.Expires).Truncate(time.Second)
	if !exp.After(at) {
		return "", exp, database.ErrExpired
	}
	jti, err := uuid.NewRandom()
	if err != nil {
		return "", exp, err
	}
	claims := Claims{SID: s.ID, RegisteredClaims: jwt.RegisteredClaims{
		Subject: s.UserID.Hex(), ID: jti.String(), Issuer: t.Issuer, Audience: jwt.ClaimStrings{t.Audience},
		IssuedAt: jwt.NewNumericDate(at), NotBefore: jwt.NewNumericDate(at), ExpiresAt: jwt.NewNumericDate(exp),
	}}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.Signing)
	return signed, exp, err
}
func (t Tokens) Verify(value string) (Claims, error) {
	claims := Claims{}
	token, err := jwt.ParseWithClaims(value, &claims, func(token *jwt.Token) (any, error) { return t.Signing, nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer(t.Issuer), jwt.WithAudience(t.Audience),
		jwt.WithExpirationRequired(), jwt.WithIssuedAt(), jwt.WithTimeFunc(t.Clock), jwt.WithStrictDecoding())
	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) && !errors.Is(err, jwt.ErrTokenSignatureInvalid) {
			return Claims{}, ErrTokenExpired
		}
		return Claims{}, ErrToken
	}
	if _, e := bson.ObjectIDFromHex(claims.Subject); e != nil || !token.Valid || !ValidUUID(claims.SID) || !ValidUUID(claims.ID) ||
		claims.IssuedAt == nil || claims.NotBefore == nil || !claims.NotBefore.Equal(claims.IssuedAt.Time) ||
		!claims.ExpiresAt.After(claims.IssuedAt.Time) || claims.ExpiresAt.Sub(claims.IssuedAt.Time) > t.AccessTTL {
		return Claims{}, ErrToken
	}
	return claims, nil
}
