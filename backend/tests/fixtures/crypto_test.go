package fixtures

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/json"
	"os"
	"strconv"
	"strings"
	"testing"

	"golang.org/x/crypto/argon2"
)

func TestV1InteroperabilityVector(t *testing.T) {
	var fixture struct {
		UserID, NotebookID, NoteID, Password, NotebookKey, DerivedKey, NotebookAAD, NoteAAD, NotePlaintext string
		NotebookRequest                                                                                    struct {
			ID, EncryptedNotebookKey, KeyNonce string
			CryptoVersion                      int
			KDF                                struct {
				Algorithm, Salt                               string
				Iterations, MemoryKiB, Parallelism, KeyLength int
			}
		}
		NoteRequest struct {
			ID, Ciphertext, Nonce string
			CryptoVersion         int
		}
	}
	file, err := os.ReadFile("crypto-v1.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(file, &fixture); err != nil {
		t.Fatal(err)
	}
	decode := func(s string) []byte {
		b, err := base64.StdEncoding.Strict().DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	envelope := fixture.NotebookRequest
	note := fixture.NoteRequest
	kdf := envelope.KDF
	if envelope.ID != fixture.NotebookID || note.ID != fixture.NoteID {
		t.Fatal("fixture identifiers disagree")
	}
	keyAAD := strings.Join([]string{"safevault", "notebook-key", fixture.UserID, envelope.ID, strconv.Itoa(envelope.CryptoVersion), "1", kdf.Algorithm, kdf.Salt, strconv.Itoa(kdf.MemoryKiB), strconv.Itoa(kdf.Iterations), strconv.Itoa(kdf.Parallelism), strconv.Itoa(kdf.KeyLength)}, "\n")
	noteAAD := strings.Join([]string{"safevault", "note", fixture.UserID, envelope.ID, note.ID, strconv.Itoa(note.CryptoVersion), "1"}, "\n")
	if keyAAD != fixture.NotebookAAD || noteAAD != fixture.NoteAAD {
		t.Fatal("AAD serialization disagrees with fixture")
	}
	derived := argon2.IDKey([]byte(fixture.Password), decode(kdf.Salt), uint32(kdf.Iterations), uint32(kdf.MemoryKiB), uint8(kdf.Parallelism), uint32(kdf.KeyLength))
	if !bytes.Equal(derived, decode(fixture.DerivedKey)) {
		t.Fatal("derived key disagrees with fixture")
	}
	open := func(key []byte, nonce, payload, aad string) []byte {
		block, err := aes.NewCipher(key)
		if err != nil {
			t.Fatal(err)
		}
		gcm, err := cipher.NewGCM(block)
		if err != nil {
			t.Fatal(err)
		}
		plaintext, err := gcm.Open(nil, decode(nonce), decode(payload), []byte(aad))
		if err != nil {
			t.Fatal(err)
		}
		return plaintext
	}
	notebookKey := open(derived, envelope.KeyNonce, envelope.EncryptedNotebookKey, keyAAD)
	if !bytes.Equal(notebookKey, decode(fixture.NotebookKey)) {
		t.Fatal("envelope unwrap failed")
	}
	if string(open(notebookKey, note.Nonce, note.Ciphertext, noteAAD)) != fixture.NotePlaintext {
		t.Fatal("note plaintext disagrees with fixture")
	}
}
