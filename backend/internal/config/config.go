package config

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env, Name, Port, PublicURL, FrontendURL, MongoURI, Database                   string
	ClientID, ClientSecret, RedirectURI, Issuer, Audience, LogLevel               string
	Origins, TrustedProxies                                                       []string
	JWTSecret, CSRFSecret                                                         []byte
	Secure                                                                        bool
	Connect, Operation, OAuthTTL, AccessTTL, RefreshTTL, SessionTTL               time.Duration
	ReadHeader, Read, Write, Idle, Shutdown                                       time.Duration
	BodyBytes, CipherBytes, Notebooks, Notes, Page, MaxPage, IP, AuthIP, UserRate int
}

func Load() (Config, error) {
	var c Config
	var problem error
	get := func(k, d string) string {
		if v, ok := os.LookupEnv(k); ok {
			return v
		}
		return d
	}
	required := func(k string) string {
		v := get(k, "")
		if strings.TrimSpace(v) == "" {
			problem = fmt.Errorf("%s is required", k)
		}
		return v
	}
	integer := func(k string, d, max int) int {
		n, e := strconv.Atoi(get(k, strconv.Itoa(d)))
		if e != nil || n < 1 || n > max {
			problem = fmt.Errorf("%s must be an integer from 1 to %d", k, max)
		}
		return n
	}
	seconds := func(k string, d, max int) time.Duration { return time.Duration(integer(k, d, max)) * time.Second }
	secret := func(k string) []byte {
		b, e := base64.StdEncoding.Strict().DecodeString(required(k))
		if e != nil || len(b) < 32 {
			problem = fmt.Errorf("%s requires at least 32 random bytes encoded as padded Base64", k)
		}
		return b
	}
	c.Env = get("APP_ENV", "development")
	c.Name = get("APP_NAME", "SafeVault")
	c.Port = strconv.Itoa(integer("PORT", 8080, 65535))
	c.PublicURL = get("PUBLIC_API_URL", "http://localhost:8080")
	c.FrontendURL = get("FRONTEND_URL", "http://localhost:5173")
	c.MongoURI = required("MONGODB_URI")
	c.Database = get("MONGODB_DATABASE", "safevault")
	c.ClientID = required("GOOGLE_CLIENT_ID")
	c.ClientSecret = required("GOOGLE_CLIENT_SECRET")
	c.RedirectURI = get("GOOGLE_REDIRECT_URI", c.PublicURL+"/api/v1/auth/google/callback")
	c.Issuer = get("JWT_ISSUER", "safevault-api")
	c.Audience = get("JWT_AUDIENCE", "safevault-api")
	c.LogLevel = get("LOG_LEVEL", "info")
	c.JWTSecret = secret("JWT_SECRET")
	c.CSRFSecret = secret("CSRF_SECRET")
	c.Connect = seconds("MONGODB_CONNECT_TIMEOUT_SECONDS", 10, 120)
	c.Operation = seconds("MONGODB_OPERATION_TIMEOUT_SECONDS", 10, 120)
	c.OAuthTTL = seconds("OAUTH_STATE_TTL_SECONDS", 300, 600)
	c.AccessTTL = seconds("ACCESS_TOKEN_TTL_SECONDS", 300, 300)
	c.RefreshTTL = seconds("REFRESH_TOKEN_TTL_SECONDS", 900, 900)
	c.SessionTTL = seconds("SESSION_MAX_AGE_SECONDS", 28800, 28800)
	c.ReadHeader = seconds("HTTP_READ_HEADER_TIMEOUT_SECONDS", 5, 120)
	c.Read = seconds("HTTP_READ_TIMEOUT_SECONDS", 15, 300)
	c.Write = seconds("HTTP_WRITE_TIMEOUT_SECONDS", 30, 300)
	c.Idle = seconds("HTTP_IDLE_TIMEOUT_SECONDS", 60, 600)
	c.Shutdown = seconds("SHUTDOWN_TIMEOUT_SECONDS", 15, 300)
	c.BodyBytes = integer("MAX_REQUEST_BODY_BYTES", 2097152, 8388608)
	c.CipherBytes = integer("MAX_NOTE_CIPHERTEXT_BYTES", 1048576, 4194304)
	c.Notebooks = integer("MAX_NOTEBOOKS_PER_USER", 100, 10000)
	c.Notes = integer("MAX_NOTES_PER_NOTEBOOK", 1000, 10000)
	c.Page = integer("DEFAULT_PAGE_SIZE", 20, 100)
	c.MaxPage = integer("MAX_PAGE_SIZE", 100, 100)
	c.IP = integer("RATE_LIMIT_REQUESTS_PER_MINUTE", 60, 100000)
	c.AuthIP = integer("AUTH_RATE_LIMIT_REQUESTS_PER_MINUTE", 10, 100000)
	c.UserRate = integer("USER_RATE_LIMIT_REQUESTS_PER_MINUTE", 60, 100000)
	if p := get("TRUSTED_PROXIES", ""); p != "" {
		c.TrustedProxies = strings.Split(p, ",")
	}
	c.Origins = strings.Split(get("CORS_ALLOWED_ORIGINS", c.FrontendURL), ",")
	var err error
	c.Secure, err = strconv.ParseBool(get("COOKIE_SECURE", "true"))
	if problem != nil {
		return c, problem
	}
	if err != nil || get("COOKIE_SAME_SITE", "lax") != "lax" || (c.Env != "development" && c.Env != "production") ||
		(!c.Secure && (c.Env != "development" || !strings.HasPrefix(c.PublicURL, "http://"))) {
		return c, fmt.Errorf("invalid application environment or cookie configuration")
	}
	if bytes.Equal(c.JWTSecret, c.CSRFSecret) || c.Issuer == "" || c.Audience == "" || c.Database == "" || c.Page > c.MaxPage || c.AccessTTL > c.RefreshTTL || c.RefreshTTL > c.SessionTTL || c.Write <= c.Operation || c.CipherBytes < 17 {
		return c, fmt.Errorf("inconsistent secrets, token lifetimes, request limits, or server timeouts")
	}
	allowed := false
	for _, origin := range append(append([]string{}, c.Origins...), c.FrontendURL, c.PublicURL) {
		u, e := url.Parse(origin)
		if e != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(origin, "#") ||
			(u.Scheme != "https" && !(u.Scheme == "http" && c.Env == "development" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))) {
			return c, fmt.Errorf("deployment URLs and CORS origins must be HTTPS origins or local development origins")
		}
		for _, candidate := range c.Origins {
			if candidate == c.FrontendURL {
				allowed = true
			}
		}
	}
	if !allowed || c.RedirectURI != c.PublicURL+"/api/v1/auth/google/callback" {
		return c, fmt.Errorf("frontend must be allowlisted and Google callback must match PUBLIC_API_URL")
	}
	return c, nil
}
