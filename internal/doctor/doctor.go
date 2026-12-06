// Package doctor checks SPF, DKIM, DMARC, and MX records for a domain.
package doctor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
)

// Status is the outcome of one DNS check.
type Status string

const (
	Pass Status = "pass"
	Warn Status = "warn"
	Fail Status = "fail"
)

// Check is one DNS finding.
type Check struct {
	Name   string `json:"name"`
	Status Status `json:"status"`
	Detail string `json:"detail"`
}

// Report is the full doctor result for a domain.
type Report struct {
	Domain string  `json:"domain"`
	Checks []Check `json:"checks"`
}

// Failed reports whether any check has status fail.
func (r Report) Failed() bool {
	for _, check := range r.Checks {
		if check.Status == Fail {
			return true
		}
	}
	return false
}

// MX is one mail exchanger.
type MX struct {
	Host string
	Pref uint16
}

// Resolver looks up DNS. A not-found name returns an empty result and a nil error.
type Resolver interface {
	LookupTXT(ctx context.Context, name string) ([]string, error)
	LookupMX(ctx context.Context, name string) ([]MX, error)
}

// DefaultDKIMSelectors are tried when the operator does not pass one.
var DefaultDKIMSelectors = []string{
	"resend",
	"amazonses",
	"google",
	"selector1",
	"selector2",
	"s1",
	"s2",
	"k1",
	"default",
	"mail",
}

// NormalizeDomain lowercases a DNS name and rejects anything the doctor should not query.
func NormalizeDomain(domain string) (string, error) {
	domain = strings.TrimSpace(strings.ToLower(domain))
	domain = strings.TrimSuffix(domain, ".")
	if domain == "" || len(domain) > 253 || strings.Contains(domain, "..") || !strings.Contains(domain, ".") {
		return "", errors.New("enter a domain like example.com")
	}
	for _, label := range strings.Split(domain, ".") {
		if label == "" || len(label) > 63 {
			return "", errors.New("enter a domain like example.com")
		}
		for _, char := range label {
			if (char < 'a' || char > 'z') && (char < '0' || char > '9') && char != '-' {
				return "", errors.New("use the ASCII or punycode form of the domain")
			}
		}
	}
	return domain, nil
}

// Inspect queries DNS and returns a report. selectors limits the DKIM lookup;
// an empty list probes DefaultDKIMSelectors and treats a miss as a warning.
func Inspect(ctx context.Context, resolver Resolver, domain string, selectors []string) (Report, error) {
	normalized, err := NormalizeDomain(domain)
	if err != nil {
		return Report{}, err
	}
	report := Report{Domain: normalized}
	report.Checks = append(report.Checks, checkSPF(ctx, resolver, normalized))
	report.Checks = append(report.Checks, checkDKIM(ctx, resolver, normalized, selectors)...)
	report.Checks = append(report.Checks, checkDMARC(ctx, resolver, normalized))
	report.Checks = append(report.Checks, checkMX(ctx, resolver, normalized))
	return report, nil
}

func checkSPF(ctx context.Context, resolver Resolver, domain string) Check {
	records, err := resolver.LookupTXT(ctx, domain)
	if err != nil {
		return Check{Name: "SPF", Status: Fail, Detail: err.Error()}
	}
	var spf []string
	for _, record := range records {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(record)), "v=spf1") {
			spf = append(spf, strings.Join(strings.Fields(record), " "))
		}
	}
	if len(spf) == 0 {
		return Check{Name: "SPF", Status: Fail, Detail: "no TXT record starting with v=spf1"}
	}
	if len(spf) > 1 {
		return Check{Name: "SPF", Status: Fail, Detail: "more than one SPF record; receivers treat that as no SPF"}
	}
	record := spf[0]
	switch {
	case hasMechanism(record, "+all") || hasMechanism(record, "all") && !hasMechanism(record, "-all") && !hasMechanism(record, "~all") && !hasMechanism(record, "?all"):
		// "all" without a qualifier means +all.
		if hasMechanism(record, "+all") || mechanism(record, "all") {
			return Check{Name: "SPF", Status: Fail, Detail: record + " — +all authorizes every sender"}
		}
	case hasMechanism(record, "?all"):
		return Check{Name: "SPF", Status: Warn, Detail: record + " — ?all is neutral"}
	case !hasMechanism(record, "-all") && !hasMechanism(record, "~all"):
		return Check{Name: "SPF", Status: Warn, Detail: record + " — no -all or ~all"}
	}
	return Check{Name: "SPF", Status: Pass, Detail: record}
}

func mechanism(record string, name string) bool {
	for _, field := range strings.Fields(record) {
		if strings.EqualFold(field, name) {
			return true
		}
	}
	return false
}

func hasMechanism(record string, name string) bool {
	return mechanism(record, name)
}

func checkDKIM(ctx context.Context, resolver Resolver, domain string, selectors []string) []Check {
	explicit := len(selectors) > 0
	if !explicit {
		selectors = DefaultDKIMSelectors
	}
	var found []string
	var failures []string
	for _, selector := range selectors {
		selector = strings.TrimSpace(strings.ToLower(selector))
		if selector == "" || strings.Contains(selector, ".") {
			failures = append(failures, selector+" is not a selector")
			continue
		}
		name := selector + "._domainkey." + domain
		records, err := resolver.LookupTXT(ctx, name)
		if err != nil {
			failures = append(failures, name+": "+err.Error())
			continue
		}
		record := strings.Join(records, "")
		if record == "" {
			continue
		}
		if dkimRevoked(record) {
			failures = append(failures, selector+" has an empty p= (revoked)")
			continue
		}
		if strings.Contains(strings.ToLower(record), "v=dkim1") || strings.Contains(strings.ToLower(record), "p=") {
			found = append(found, selector)
		}
	}
	if explicit && len(failures) > 0 && len(found) == 0 {
		return []Check{{Name: "DKIM", Status: Fail, Detail: strings.Join(failures, "; ")}}
	}
	if len(found) == 0 {
		detail := "no DKIM TXT at common selectors; pass --dkim-selector if yours is different"
		status := Warn
		if explicit {
			detail = "no DKIM key for " + strings.Join(selectors, ", ")
			status = Fail
		}
		return []Check{{Name: "DKIM", Status: status, Detail: detail}}
	}
	detail := "found at " + strings.Join(found, ", ")
	if len(failures) > 0 {
		detail += "; also " + strings.Join(failures, "; ")
	}
	return []Check{{Name: "DKIM", Status: Pass, Detail: detail}}
}

func dkimRevoked(record string) bool {
	lower := strings.ToLower(record)
	for _, part := range strings.Split(lower, ";") {
		part = strings.TrimSpace(part)
		if strings.HasPrefix(part, "p=") && strings.TrimSpace(strings.TrimPrefix(part, "p=")) == "" {
			return true
		}
	}
	return false
}

func checkDMARC(ctx context.Context, resolver Resolver, domain string) Check {
	name := "_dmarc." + domain
	records, err := resolver.LookupTXT(ctx, name)
	if err != nil {
		return Check{Name: "DMARC", Status: Fail, Detail: err.Error()}
	}
	var dmarc string
	for _, record := range records {
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(record)), "v=dmarc1") {
			dmarc = strings.Join(strings.Fields(record), " ")
			break
		}
	}
	if dmarc == "" {
		return Check{Name: "DMARC", Status: Fail, Detail: "no TXT record at " + name}
	}
	policy := tagValue(dmarc, "p")
	switch strings.ToLower(policy) {
	case "reject", "quarantine":
		return Check{Name: "DMARC", Status: Pass, Detail: dmarc}
	case "none", "":
		return Check{Name: "DMARC", Status: Warn, Detail: dmarc + " — p=none monitors and does not ask receivers to quarantine"}
	default:
		return Check{Name: "DMARC", Status: Warn, Detail: dmarc + " — unrecognized p= value"}
	}
}

func tagValue(record string, key string) string {
	for _, part := range strings.Split(record, ";") {
		name, value, ok := strings.Cut(strings.TrimSpace(part), "=")
		if ok && strings.EqualFold(strings.TrimSpace(name), key) {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func checkMX(ctx context.Context, resolver Resolver, domain string) Check {
	records, err := resolver.LookupMX(ctx, domain)
	if err != nil {
		return Check{Name: "MX", Status: Fail, Detail: err.Error()}
	}
	if len(records) == 0 {
		return Check{Name: "MX", Status: Warn, Detail: "no MX records; inbound routing is not published yet"}
	}
	parts := make([]string, 0, len(records))
	cloudflare := false
	for _, record := range records {
		host := strings.TrimSuffix(record.Host, ".")
		parts = append(parts, fmt.Sprintf("%d %s", record.Pref, host))
		if strings.Contains(strings.ToLower(host), "cloudflare") {
			cloudflare = true
		}
	}
	detail := strings.Join(parts, ", ")
	if cloudflare {
		detail += " — Cloudflare routing MX"
	}
	return Check{Name: "MX", Status: Pass, Detail: detail}
}

// FormatText renders a report for a terminal.
func FormatText(report Report) string {
	var b strings.Builder
	fmt.Fprintf(&b, "domain-inbox doctor %s\n\n", report.Domain)
	fails, warns := 0, 0
	for _, check := range report.Checks {
		fmt.Fprintf(&b, "%-6s %-4s  %s\n", check.Name, check.Status, check.Detail)
		switch check.Status {
		case Fail:
			fails++
		case Warn:
			warns++
		}
	}
	fmt.Fprintf(&b, "\n%d failed, %d warnings\n", fails, warns)
	return b.String()
}

// FormatJSON renders a report as indented JSON.
func FormatJSON(report Report) (string, error) {
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return "", err
	}
	return string(encoded) + "\n", nil
}

// NetResolver uses the system resolver and treats NXDOMAIN as an empty answer.
func NetResolver() Resolver {
	return netResolver{inner: net.DefaultResolver}
}

type netResolver struct {
	inner *net.Resolver
}

func (r netResolver) LookupTXT(ctx context.Context, name string) ([]string, error) {
	records, err := r.inner.LookupTXT(ctx, name)
	if isNotFound(err) {
		return nil, nil
	}
	return records, err
}

func (r netResolver) LookupMX(ctx context.Context, name string) ([]MX, error) {
	records, err := r.inner.LookupMX(ctx, name)
	if isNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out := make([]MX, 0, len(records))
	for _, record := range records {
		out = append(out, MX{Host: record.Host, Pref: record.Pref})
	}
	return out, nil
}

func isNotFound(err error) bool {
	var dnsErr *net.DNSError
	return errors.As(err, &dnsErr) && dnsErr.IsNotFound
}
