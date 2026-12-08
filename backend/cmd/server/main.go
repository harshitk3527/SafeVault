package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"

	"github.com/harshitk1607/SafeVault-backend/internal/api"
	"github.com/harshitk1607/SafeVault-backend/internal/auth"
	"github.com/harshitk1607/SafeVault-backend/internal/config"
	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

func main() {
	c, err := config.Load()
	if err != nil {
		slog.Error("invalid configuration", "reason", err.Error())
		os.Exit(1)
	}
	var level slog.Level
	if err = level.UnmarshalText([]byte(strings.ToUpper(c.LogLevel))); err != nil {
		slog.Error("invalid LOG_LEVEL")
		os.Exit(1)
	}
	opts := &slog.HandlerOptions{Level: level}
	var handler slog.Handler = slog.NewTextHandler(os.Stdout, opts)
	if c.Env == "production" {
		handler = slog.NewJSONHandler(os.Stdout, opts)
	}
	log := slog.New(handler)
	root, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if !run(root, c, log) {
		os.Exit(1)
	}
}

func run(root context.Context, c config.Config, log *slog.Logger) bool {
	ctx, cancel := context.WithTimeout(root, c.Connect)
	store, err := database.Open(ctx, c.MongoURI, c.Database, c.Connect)
	cancel()
	if err != nil {
		log.Error("startup failed", "component", "mongodb_connection")
		return false
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), c.Shutdown)
		defer cancel()
		if store.Client.Disconnect(ctx) != nil {
			log.Error("shutdown failed", "component", "mongodb")
		}
	}()
	ctx, cancel = context.WithTimeout(root, c.Operation)
	err = store.Indexes(ctx)
	cancel()
	if err != nil {
		log.Error("startup failed", "component", "mongodb_indexes")
		return false
	}

	ctx, cancel = context.WithTimeout(root, c.Connect)
	provider, err := oidc.NewProvider(ctx, "https://accounts.google.com")
	cancel()
	if err != nil {
		log.Error("startup failed", "component", "google_oidc_discovery")
		return false
	}
	tokens := auth.Tokens{Signing: c.JWTSecret, CSRFKey: c.CSRFSecret, Issuer: c.Issuer, Audience: c.Audience, AccessTTL: c.AccessTTL, Clock: time.Now}
	google := auth.Google{Store: store, Config: oauth2.Config{
		ClientID: c.ClientID, ClientSecret: c.ClientSecret, RedirectURL: c.RedirectURI, Endpoint: provider.Endpoint(), Scopes: []string{oidc.ScopeOpenID, "email", "profile"},
	}, Verifier: provider.Verifier(&oidc.Config{ClientID: c.ClientID, SupportedSigningAlgs: []string{oidc.RS256}}), Clock: time.Now, TTL: c.OAuthTTL}
	gin.SetMode(gin.ReleaseMode)
	application := api.API{Config: c, Store: store, Google: google, Sessions: auth.Sessions{Store: store, Tokens: tokens, RefreshTTL: c.RefreshTTL, MaxAge: c.SessionTTL}, Log: log}
	router, err := application.Router()
	if err != nil {
		log.Error("startup failed", "component", "trusted_proxies")
		return false
	}
	server := &http.Server{Addr: ":" + c.Port, Handler: router, ReadHeaderTimeout: c.ReadHeader, ReadTimeout: c.Read, WriteTimeout: c.Write, IdleTimeout: c.Idle, MaxHeaderBytes: 32 << 10}
	results := make(chan error, 1)
	go func() { results <- server.ListenAndServe() }()
	log.Info("starting HTTP server", "app", c.Name, "port", c.Port)
	select {
	case err = <-results:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Error("HTTP server stopped unexpectedly")
			return false
		}
	case <-root.Done():
		ctx, cancel := context.WithTimeout(context.Background(), c.Shutdown)
		defer cancel()
		if err = server.Shutdown(ctx); err != nil {
			_ = server.Close()
			log.Error("HTTP shutdown deadline exceeded")
			return false
		}
	}
	return true
}
