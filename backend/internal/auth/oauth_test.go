package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	jose "github.com/go-jose/go-jose/v4"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/oauth2"

	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

type oauthMemory map[string]database.OAuth

func (m oauthMemory) SaveOAuth(_ context.Context, row database.OAuth) error {
	m[row.State] = row
	return nil
}
func (m oauthMemory) TakeOAuth(_ context.Context, state, browser string, at time.Time) (database.OAuth, error) {
	row, ok := m[state]
	if !ok || row.Browser != browser || !at.Before(row.Expires) {
		return row, database.ErrNotFound
	}
	delete(m, state)
	return row, nil
}

func TestMockGoogleFlow(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	var provider *httptest.Server
	var nonce, challenge, variant string
	provider = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/jwks":
			_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, KeyID: "test", Algorithm: "RS256", Use: "sig"}}})
		case "/token":
			if r.ParseForm() != nil || r.Form.Get("code") != "dummy-code" || oauth2.S256ChallengeFromVerifier(r.Form.Get("code_verifier")) != challenge {
				w.WriteHeader(400)
				return
			}
			claims := jwt.MapClaims{"iss": provider.URL, "aud": "client-id", "sub": "google-subject", "exp": now.Add(time.Minute).Unix(), "nonce": nonce, "email": "fixture@example.test", "email_verified": true}
			switch variant {
			case "nonce":
				claims["nonce"] = "wrong"
			case "issuer":
				claims["iss"] = "https://wrong.example"
			case "audience":
				claims["aud"] = "wrong-client"
			case "expiration":
				claims["exp"] = now.Add(-time.Second).Unix()
			case "email":
				claims["email_verified"] = false
			}
			token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
			token.Header["kid"] = "test"
			signingKey := key
			if variant == "signature" {
				var err error
				signingKey, err = rsa.GenerateKey(rand.Reader, 2048)
				if err != nil {
					w.WriteHeader(500)
					return
				}
			}
			raw, err := token.SignedString(signingKey)
			if err != nil {
				w.WriteHeader(500)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "dummy", "token_type": "Bearer", "id_token": raw})
		default:
			w.WriteHeader(404)
		}
	}))
	defer provider.Close()
	ctx := context.Background()
	memory := oauthMemory{}
	g := Google{Store: memory, Config: oauth2.Config{ClientID: "client-id", ClientSecret: "dummy", RedirectURL: "http://localhost/callback", Endpoint: oauth2.Endpoint{AuthURL: provider.URL + "/authorize", TokenURL: provider.URL + "/token"}, Scopes: []string{"openid", "email", "profile"}}, Verifier: oidc.NewVerifier(provider.URL, oidc.NewRemoteKeySet(ctx, provider.URL+"/jwks"), &oidc.Config{ClientID: "client-id", Now: func() time.Time { return now }}), Clock: func() time.Time { return now }, TTL: 5 * time.Minute}
	for _, kind := range []string{"valid", "nonce", "issuer", "audience", "expiration", "email", "signature", "pkce", "expired state"} {
		t.Run(kind, func(t *testing.T) {
			variant = kind
			location, state, browser, err := g.Begin(ctx)
			path, e := url.Parse(location)
			if err != nil || e != nil || !ValidOpaque(state) || !ValidOpaque(browser) {
				t.Fatalf("begin: %v", err)
			}
			params := path.Query()
			nonce, challenge = params.Get("nonce"), params.Get("code_challenge")
			if path.Path != "/authorize" || !ValidOpaque(nonce) || params.Get("state") != state || params.Get("code_challenge_method") != "S256" || params.Get("scope") != "openid email profile" || params.Get("redirect_uri") != "http://localhost/callback" {
				t.Fatal("incorrect authorization URL")
			}
			wrong, _ := Random()
			if _, err = g.Complete(ctx, state, wrong, "dummy-code"); !errors.Is(err, ErrOAuthState) {
				t.Fatalf("browser binding: %v", err)
			}
			if kind == "expired state" {
				now = now.Add(5 * time.Minute)
				if _, err = g.Complete(ctx, state, browser, "dummy-code"); !errors.Is(err, ErrOAuthState) {
					t.Fatalf("expired state: %v", err)
				}
				return
			}
			if kind == "pkce" {
				challenge = "different"
			}
			profile, err := g.Complete(ctx, state, browser, "dummy-code")
			if kind == "valid" {
				if err != nil || profile.Sub != "google-subject" || profile.Email != "fixture@example.test" {
					t.Fatalf("callback: %v", err)
				}
			} else if !errors.Is(err, ErrOAuthProvider) {
				t.Fatalf("expected provider error: %v", err)
			}
			if _, err = g.Complete(ctx, state, browser, "dummy-code"); !errors.Is(err, ErrOAuthState) {
				t.Fatalf("replay: %v", err)
			}
		})
	}
}
