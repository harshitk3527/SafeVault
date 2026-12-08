package auth

import (
	"context"
	"crypto/subtle"
	"errors"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/harshitk1607/SafeVault-backend/internal/database"
)

var ErrOAuthState = errors.New("invalid OAuth state")
var ErrOAuthProvider = errors.New("OAuth authentication failed")

type OAuthStore interface {
	SaveOAuth(context.Context, database.OAuth) error
	TakeOAuth(context.Context, string, string, time.Time) (database.OAuth, error)
}
type Google struct {
	Store    OAuthStore
	Config   oauth2.Config
	Verifier *oidc.IDTokenVerifier
	Clock    func() time.Time
	TTL      time.Duration
}

func (g Google) Begin(ctx context.Context) (location, state, browser string, err error) {
	state, err = Random()
	if err != nil {
		return
	}
	browser, err = Random()
	if err != nil {
		return
	}
	nonce, e := Random()
	if e != nil {
		return "", "", "", e
	}
	verifier := oauth2.GenerateVerifier()
	err = g.Store.SaveOAuth(ctx, database.OAuth{State: Hash(state), Browser: Hash(browser), Nonce: nonce, Verifier: verifier, Expires: g.Clock().Add(g.TTL)})
	if err != nil {
		return "", "", "", err
	}
	return g.Config.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), state, browser, nil
}
func (g Google) Complete(ctx context.Context, state, browser, code string) (database.User, error) {
	if !ValidOpaque(state) || !ValidOpaque(browser) {
		return database.User{}, ErrOAuthState
	}
	row, err := g.Store.TakeOAuth(ctx, Hash(state), Hash(browser), g.Clock())
	if errors.Is(err, database.ErrNotFound) {
		return database.User{}, ErrOAuthState
	}
	if err != nil {
		return database.User{}, err
	}
	if code == "" {
		return database.User{}, ErrOAuthProvider
	}
	token, err := g.Config.Exchange(ctx, code, oauth2.VerifierOption(row.Verifier))
	if err != nil {
		return database.User{}, ErrOAuthProvider
	}
	raw, ok := token.Extra("id_token").(string)
	if !ok {
		return database.User{}, ErrOAuthProvider
	}
	id, err := g.Verifier.Verify(ctx, raw)
	if err != nil || id.Subject == "" || subtle.ConstantTimeCompare([]byte(id.Nonce), []byte(row.Nonce)) != 1 {
		return database.User{}, ErrOAuthProvider
	}
	var claims struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
		Name     string `json:"name"`
		Picture  string `json:"picture"`
	}
	if err = id.Claims(&claims); err != nil || !claims.Verified || claims.Email == "" {
		return database.User{}, ErrOAuthProvider
	}
	return database.User{Sub: id.Subject, Email: claims.Email, Name: claims.Name, Picture: claims.Picture}, nil
}
