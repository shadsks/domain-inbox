package main

import (
	"bytes"
	"context"
	"strings"
	"testing"

	"domain-inbox/internal/doctor"
)

type stubResolver struct {
	txt map[string][]string
	mx  map[string][]doctor.MX
}

func (s stubResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	return s.txt[name], nil
}

func (s stubResolver) LookupMX(_ context.Context, name string) ([]doctor.MX, error) {
	return s.mx[name], nil
}

func TestDoctorCommandExitCodes(t *testing.T) {
	resolver := stubResolver{
		txt: map[string][]string{
			"example.com":                   {"v=spf1 -all"},
			"_dmarc.example.com":            {"v=DMARC1; p=quarantine"},
			"resend._domainkey.example.com": {"v=DKIM1; p=abc"},
		},
		mx: map[string][]doctor.MX{
			"example.com": {{Host: "mx.example.com.", Pref: 10}},
		},
	}
	var stdout, stderr bytes.Buffer
	if code := run([]string{"doctor", "example.com", "--dkim-selector", "resend", "--json"}, &stdout, &stderr, resolver); code != 0 {
		t.Fatalf("exit %d\n%s\n%s", code, stdout.String(), stderr.String())
	}
	if !strings.Contains(stdout.String(), `"status": "pass"`) {
		t.Fatalf("json: %s", stdout.String())
	}

	stdout.Reset()
	if code := run([]string{"doctor", "missing.example"}, &stdout, &stderr, stubResolver{}); code != 1 {
		t.Fatalf("missing records should fail the command, got %d\n%s", code, stdout.String())
	}
	if code := run([]string{"doctor"}, &stdout, &stderr, stubResolver{}); code != 2 {
		t.Fatalf("usage exit %d", code)
	}
}

func TestWorkerSnippetCommand(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := run([]string{"worker-snippet", "--inbound-url", "https://example.convex.site/inbound"}, &stdout, &stderr, stubResolver{})
	if code != 0 {
		t.Fatal(code)
	}
	if !strings.Contains(stdout.String(), "async email(message, env)") {
		t.Fatal("stdout should be the worker")
	}
	if !strings.Contains(stderr.String(), "wrangler secret put") {
		t.Fatal("stderr should explain secrets")
	}
}
