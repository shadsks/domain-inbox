// Package snippet prints the Cloudflare Email Worker that posts inbound mail
// to a Convex HTTP action.
package snippet

import (
	_ "embed"
	"errors"
	"strings"
)

//go:embed email-worker.js
var source string

// Source is the worker program, identical to worker/src/index.js.
func Source() string {
	return source
}

// WithComment prepends the inbound URL as a comment. The URL is not embedded
// as a secret; the worker still reads INBOUND_URL from the environment.
func WithComment(inboundURL string) (string, error) {
	if inboundURL == "" {
		inboundURL = "https://<deployment>.convex.site/inbound"
	}
	if strings.ContainsAny(inboundURL, "\r\n") || strings.Contains(inboundURL, "*/") {
		return "", errors.New("inbound URL cannot contain a newline")
	}
	header := "// Suggested INBOUND_URL for this deployment:\n//   " + inboundURL + "\n" +
		"// Set it with: npx wrangler secret put INBOUND_URL\n" +
		"// Set the matching HMAC secret with: npx wrangler secret put INBOUND_HMAC_SECRET\n\n"
	return header + source, nil
}
