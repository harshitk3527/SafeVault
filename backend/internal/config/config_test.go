package config

import (
	"bytes"
	"encoding/base64"
	"testing"
)

func TestConfigurationBoundaries(t *testing.T) {
	for k, v := range map[string]string{
		"APP_ENV": "development", "MONGODB_URI": "mongodb://localhost:27017/?replicaSet=rs0", "GOOGLE_CLIENT_ID": "fixture",
		"GOOGLE_CLIENT_SECRET": "fixture", "PUBLIC_API_URL": "http://localhost:8080", "FRONTEND_URL": "http://localhost:5173",
		"CORS_ALLOWED_ORIGINS": "http://localhost:5173", "GOOGLE_REDIRECT_URI": "http://localhost:8080/api/v1/auth/google/callback",
		"JWT_SECRET":  base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32)),
		"CSRF_SECRET": base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{2}, 32)), "COOKIE_SECURE": "false",
	} {
		t.Setenv(k, v)
	}
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ key, value string }{
		{"FRONTEND_URL", "https://untrusted.example"}, {"GOOGLE_REDIRECT_URI", "https://untrusted.example"},
		{"APP_ENV", "production"}, {"JWT_SECRET", "short"}, {"ACCESS_TOKEN_TTL_SECONDS", "301"},
		{"REFRESH_TOKEN_TTL_SECONDS", "901"}, {"SESSION_MAX_AGE_SECONDS", "28801"}, {"CORS_ALLOWED_ORIGINS", "*"},
	} {
		t.Run(row.key, func(t *testing.T) {
			t.Setenv(row.key, row.value)
			if _, err := Load(); err == nil {
				t.Fatal("unsafe configuration accepted")
			}
		})
	}
}
