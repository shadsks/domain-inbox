package doctor

import (
	"context"
	"errors"
	"strings"
	"testing"
)

type fakeResolver struct {
	txt map[string][]string
	mx  map[string][]MX
	err map[string]error
}

func (f fakeResolver) LookupTXT(_ context.Context, name string) ([]string, error) {
	if err := f.err[name]; err != nil {
		return nil, err
	}
	return f.txt[name], nil
}

func (f fakeResolver) LookupMX(_ context.Context, name string) ([]MX, error) {
	if err := f.err["mx:"+name]; err != nil {
		return nil, err
	}
	return f.mx[name], nil
}

func TestInspectHealthyDomain(t *testing.T) {
	resolver := fakeResolver{
		txt: map[string][]string{
			"example.com":                   {"v=spf1 include:amazonses.com -all"},
			"resend._domainkey.example.com": {"v=DKIM1; k=rsa; p=abc"},
			"_dmarc.example.com":            {"v=DMARC1; p=reject; rua=mailto:dmarc@example.com"},
		},
		mx: map[string][]MX{
			"example.com": {{Host: "route1.mx.cloudflare.net.", Pref: 10}},
		},
	}
	report, err := Inspect(context.Background(), resolver, "Example.COM.", []string{"resend"})
	if err != nil {
		t.Fatal(err)
	}
	if report.Failed() {
		t.Fatalf("expected no failures: %+v", report.Checks)
	}
	if got := status(report, "SPF"); got != Pass {
		t.Fatalf("SPF %s", got)
	}
	if got := status(report, "DKIM"); got != Pass {
		t.Fatalf("DKIM %s", got)
	}
	if !strings.Contains(detail(report, "MX"), "cloudflare") {
		t.Fatalf("MX detail %q", detail(report, "MX"))
	}
	text := FormatText(report)
	if !strings.Contains(text, "example.com") || !strings.Contains(text, "0 failed") {
		t.Fatalf("text report:\n%s", text)
	}
}

func TestInspectMissingAndUnsafeRecords(t *testing.T) {
	resolver := fakeResolver{
		txt: map[string][]string{
			"example.com": {"v=spf1 +all", "v=spf1 -all"},
		},
	}
	report, err := Inspect(context.Background(), resolver, "example.com", nil)
	if err != nil {
		t.Fatal(err)
	}
	if status(report, "SPF") != Fail {
		t.Fatalf("duplicate SPF should fail: %s", detail(report, "SPF"))
	}
	if status(report, "DMARC") != Fail {
		t.Fatal("missing DMARC should fail")
	}
	if status(report, "DKIM") != Warn {
		t.Fatal("missing common DKIM selectors should warn")
	}
	if status(report, "MX") != Warn {
		t.Fatal("missing MX should warn")
	}
	if !report.Failed() {
		t.Fatal("expected failures")
	}
}

func TestSPFAllAndDMARCNone(t *testing.T) {
	resolver := fakeResolver{
		txt: map[string][]string{
			"example.com":               {"v=spf1 +all"},
			"_dmarc.example.com":        {"v=DMARC1; p=none"},
			"s1._domainkey.example.com": {"v=DKIM1; p="},
		},
	}
	report, err := Inspect(context.Background(), resolver, "example.com", []string{"s1"})
	if err != nil {
		t.Fatal(err)
	}
	if status(report, "SPF") != Fail || !strings.Contains(detail(report, "SPF"), "+all") {
		t.Fatalf("SPF: %s %s", status(report, "SPF"), detail(report, "SPF"))
	}
	if status(report, "DMARC") != Warn {
		t.Fatalf("DMARC: %s", status(report, "DMARC"))
	}
	if status(report, "DKIM") != Fail {
		t.Fatalf("revoked DKIM: %s %s", status(report, "DKIM"), detail(report, "DKIM"))
	}
}

func TestNeutralSPF(t *testing.T) {
	resolver := fakeResolver{
		txt: map[string][]string{"example.com": {"v=spf1 include:_spf.example.com ?all"}},
		mx:  map[string][]MX{"example.com": {{Host: "mx.example.com.", Pref: 1}}},
	}
	report, err := Inspect(context.Background(), resolver, "example.com", nil)
	if err != nil {
		t.Fatal(err)
	}
	if status(report, "SPF") != Warn {
		t.Fatalf("SPF %s %s", status(report, "SPF"), detail(report, "SPF"))
	}
}

func TestLookupError(t *testing.T) {
	resolver := fakeResolver{err: map[string]error{"example.com": errors.New("timeout")}}
	report, err := Inspect(context.Background(), resolver, "example.com", nil)
	if err != nil {
		t.Fatal(err)
	}
	if status(report, "SPF") != Fail || !strings.Contains(detail(report, "SPF"), "timeout") {
		t.Fatalf("SPF error was not reported: %+v", report.Checks)
	}
}

func TestNormalizeDomain(t *testing.T) {
	if _, err := NormalizeDomain("not a domain"); err == nil {
		t.Fatal("expected invalid domain")
	}
	if _, err := NormalizeDomain("localhost"); err == nil {
		t.Fatal("expected a dotted name")
	}
	got, err := NormalizeDomain("Example.COM.")
	if err != nil || got != "example.com" {
		t.Fatalf("got %s %v", got, err)
	}
}

func TestFormatJSON(t *testing.T) {
	encoded, err := FormatJSON(Report{Domain: "example.com", Checks: []Check{{Name: "SPF", Status: Pass, Detail: "ok"}}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(encoded, `"name": "SPF"`) {
		t.Fatal(encoded)
	}
}

func status(report Report, name string) Status {
	for _, check := range report.Checks {
		if check.Name == name {
			return check.Status
		}
	}
	return ""
}

func detail(report Report, name string) string {
	for _, check := range report.Checks {
		if check.Name == name {
			return check.Detail
		}
	}
	return ""
}
