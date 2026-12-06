package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"domain-inbox/internal/doctor"
	"domain-inbox/internal/snippet"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, doctor.NetResolver()))
}

func run(args []string, stdout, stderr io.Writer, resolver doctor.Resolver) int {
	if len(args) == 0 {
		usage(stderr)
		return 2
	}
	switch args[0] {
	case "doctor":
		return runDoctor(args[1:], stdout, stderr, resolver)
	case "worker-snippet":
		return runSnippet(args[1:], stdout, stderr)
	case "-h", "--help", "help":
		usage(stderr)
		return 0
	default:
		fmt.Fprintf(stderr, "unknown command %q\n\n", args[0])
		usage(stderr)
		return 2
	}
}

func usage(w io.Writer) {
	fmt.Fprint(w, `domain-inbox — DNS checks and the inbound Email Worker

Usage:
  domain-inbox doctor <domain> [--dkim-selector name] [--json]
  domain-inbox worker-snippet [--inbound-url https://deployment.convex.site/inbound]

doctor looks up SPF, DKIM, DMARC, and MX. It does not change DNS.
worker-snippet prints the Cloudflare Email Worker. The same program is in worker/src/index.js.
`)
}

func runDoctor(args []string, stdout, stderr io.Writer, resolver doctor.Resolver) int {
	fs := flag.NewFlagSet("doctor", flag.ContinueOnError)
	fs.SetOutput(stderr)
	jsonOut := fs.Bool("json", false, "print JSON")
	var selectors []string
	fs.Func("dkim-selector", "DKIM selector to query (repeatable)", func(value string) error {
		selectors = append(selectors, value)
		return nil
	})
	// The domain may come before or after flags. The standard library parser
	// stops at the first non-flag, so lift the domain out first.
	var domain string
	var flagArgs []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if domain == "" && arg != "" && !strings.HasPrefix(arg, "-") {
			domain = arg
			continue
		}
		flagArgs = append(flagArgs, arg)
		if (arg == "--dkim-selector" || arg == "-dkim-selector") && i+1 < len(args) {
			i++
			flagArgs = append(flagArgs, args[i])
		}
	}
	if err := fs.Parse(flagArgs); err != nil {
		return 2
	}
	if domain == "" || fs.NArg() != 0 {
		fmt.Fprintln(stderr, "doctor needs one domain, for example: domain-inbox doctor example.com")
		return 2
	}
	report, err := doctor.Inspect(context.Background(), resolver, domain, selectors)
	if err != nil {
		fmt.Fprintln(stderr, err.Error())
		return 2
	}
	if *jsonOut {
		encoded, err := doctor.FormatJSON(report)
		if err != nil {
			fmt.Fprintln(stderr, err.Error())
			return 1
		}
		fmt.Fprint(stdout, encoded)
	} else {
		fmt.Fprint(stdout, doctor.FormatText(report))
	}
	if report.Failed() {
		return 1
	}
	return 0
}

func runSnippet(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("worker-snippet", flag.ContinueOnError)
	fs.SetOutput(stderr)
	inboundURL := fs.String("inbound-url", "", "Convex inbound URL to mention in a comment")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	source, err := snippet.WithComment(strings.TrimSpace(*inboundURL))
	if err != nil {
		fmt.Fprintln(stderr, err.Error())
		return 2
	}
	fmt.Fprintln(stderr, "stdout is the worker source. The repo copy lives at worker/src/index.js.")
	fmt.Fprintln(stderr, "Set secrets with: npx wrangler secret put INBOUND_URL")
	fmt.Fprintln(stderr, "                   npx wrangler secret put INBOUND_HMAC_SECRET")
	fmt.Fprint(stdout, source)
	return 0
}
