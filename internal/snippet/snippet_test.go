package snippet

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestEmbeddedWorkerMatchesRepo(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("caller")
	}
	repoCopy := filepath.Join(filepath.Dir(file), "..", "..", "worker", "src", "index.js")
	body, err := os.ReadFile(repoCopy)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != Source() {
		t.Fatal("worker/src/index.js and the embedded worker differ")
	}
}

func TestWithComment(t *testing.T) {
	text, err := WithComment("https://happy-animal-123.convex.site/inbound")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "async email(message, env)") {
		t.Fatal("worker handler missing")
	}
	if !strings.Contains(text, "X-Domain-Inbox-Signature") {
		t.Fatal("signature header missing")
	}
	if !strings.Contains(text, "https://happy-animal-123.convex.site/inbound") {
		t.Fatal("url comment missing")
	}
	if _, err := WithComment("https://example.com/\nINBOUND_HMAC_SECRET=nope"); err == nil {
		t.Fatal("expected newline rejection")
	}
}
