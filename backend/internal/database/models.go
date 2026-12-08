package database

import (
	"errors"
	"go.mongodb.org/mongo-driver/v2/bson"
	"time"
)

var (
	ErrNotFound  = errors.New("resource not found")
	ErrConflict  = errors.New("revision conflict")
	ErrDuplicate = errors.New("duplicate resource")
	ErrQuota     = errors.New("quota reached")
	ErrRefresh   = errors.New("invalid refresh token")
	ErrExpired   = errors.New("session expired")
	ErrRevoked   = errors.New("session revoked")
	ErrReuse     = errors.New("refresh token reused")
)

type User struct {
	ID      bson.ObjectID `bson:"_id" json:"id"`
	Sub     string        `bson:"googleSub" json:"-"`
	Email   string        `bson:"email" json:"email"`
	Name    string        `bson:"name" json:"name"`
	Picture string        `bson:"picture" json:"picture"`
	Created time.Time     `bson:"createdAt" json:"createdAt"`
	Updated time.Time     `bson:"updatedAt" json:"updatedAt"`
	Login   time.Time     `bson:"lastLoginAt" json:"lastLoginAt"`
}

type Session struct {
	ID           string        `bson:"_id" json:"id"`
	UserID       bson.ObjectID `bson:"userId" json:"-"`
	Family       string        `bson:"familyId" json:"-"`
	Created      time.Time     `bson:"createdAt" json:"createdAt"`
	Used         time.Time     `bson:"lastUsedAt" json:"lastUsedAt"`
	Expires      time.Time     `bson:"expiresAt" json:"expiresAt"`
	RefreshUntil time.Time     `bson:"refreshUntil" json:"-"`
	Revoked      *time.Time    `bson:"revokedAt" json:"-"`
	Agent        string        `bson:"userAgent" json:"userAgent"`
}

type Refresh struct {
	SessionID string     `bson:"sessionId"`
	Family    string     `bson:"familyId"`
	Hash      string     `bson:"tokenHash"`
	Status    string     `bson:"status"`
	Created   time.Time  `bson:"createdAt"`
	Expires   time.Time  `bson:"expiresAt"`
	Consumed  *time.Time `bson:"consumedAt,omitempty"`
	Cleanup   time.Time  `bson:"cleanupAt"`
}

type OAuth struct {
	State    string    `bson:"_id"`
	Browser  string    `bson:"browserHash"`
	Nonce    string    `bson:"nonce"`
	Verifier string    `bson:"verifier"`
	Expires  time.Time `bson:"expiresAt"`
}

type Metadata struct {
	Name        string `bson:"name" json:"name"`
	Description string `bson:"description" json:"description"`
	Icon        string `bson:"icon" json:"icon"`
	Color       string `bson:"color" json:"color"`
}

type KDF struct {
	Algorithm   string `bson:"algorithm" json:"algorithm"`
	Salt        string `bson:"salt" json:"salt"`
	Memory      int    `bson:"memoryKiB" json:"memoryKiB"`
	Iterations  int    `bson:"iterations" json:"iterations"`
	Parallelism int    `bson:"parallelism" json:"parallelism"`
	Length      int    `bson:"keyLength" json:"keyLength"`
}

type Envelope struct {
	Key     string `bson:"encryptedNotebookKey" json:"encryptedNotebookKey"`
	Nonce   string `bson:"keyNonce" json:"keyNonce"`
	KDF     KDF    `bson:"kdf" json:"kdf"`
	Version int    `bson:"cryptoVersion" json:"cryptoVersion"`
}

type Notebook struct {
	ID          string        `bson:"_id" json:"id"`
	UserID      bson.ObjectID `bson:"userId" json:"userId"`
	Metadata    `bson:",inline"`
	*Envelope   `bson:",inline" json:",omitempty"`
	KeyRevision int64     `bson:"keyRevision" json:"keyRevision"`
	Revision    int64     `bson:"revision" json:"revision"`
	Created     time.Time `bson:"createdAt" json:"createdAt"`
	Updated     time.Time `bson:"updatedAt" json:"updatedAt"`
}

type Note struct {
	ID         string        `bson:"_id" json:"id"`
	UserID     bson.ObjectID `bson:"userId" json:"userId"`
	NotebookID string        `bson:"notebookId" json:"notebookId"`
	Ciphertext string        `bson:"ciphertext" json:"ciphertext"`
	Nonce      string        `bson:"nonce" json:"nonce"`
	Version    int           `bson:"cryptoVersion" json:"cryptoVersion"`
	Revision   int64         `bson:"revision" json:"revision"`
	Created    time.Time     `bson:"createdAt" json:"createdAt"`
	Updated    time.Time     `bson:"updatedAt" json:"updatedAt"`
}

type Cursor struct {
	Updated time.Time
	ID      string
}
