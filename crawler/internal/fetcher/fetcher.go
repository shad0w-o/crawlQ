package fetcher

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/temoto/robotstxt"
	"golang.org/x/time/rate"
)

type Result struct {
	URL        string
	StatusCode int
	Body       []byte
	Headers    http.Header
	Error      error
}

type Fetcher struct {
	client    *http.Client
	userAgent string
	limiters  map[string]*rate.Limiter
	mu        sync.Mutex
	robots    map[string]*robotsEntry
	delay     time.Duration
}

// robots.txt of one host, fetched once by whichever worker gets there first while the others wait.
type robotsEntry struct {
	once sync.Once
	data *robotstxt.RobotsData // nil: no usable robots.txt, everything is allowed
}

// Ranges the netip checks in isPublicAddress don't cover. The IPv6 ones are translation and tunnel ranges with an
// IPv4 address inside, which a network with NAT64 or 6to4 would route to that (possibly private) IPv4 address.
var blockedPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("127.0.0.0/8"),
	netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("172.16.0.0/12"),
	netip.MustParsePrefix("192.168.0.0/16"),
	netip.MustParsePrefix("198.18.0.0/15"),  // benchmarking
	netip.MustParsePrefix("64:ff9b::/96"),   // NAT64
	netip.MustParsePrefix("64:ff9b:1::/48"), // local-use NAT64
	netip.MustParsePrefix("2001::/32"),      // Teredo
	netip.MustParsePrefix("2002::/16"),      // 6to4
}

func New(userAgent string, delay time.Duration) *Fetcher {
	f := &Fetcher{
		userAgent: userAgent,
		limiters:  make(map[string]*rate.Limiter),
		robots:    make(map[string]*robotsEntry),
		delay:     delay,
	}
	f.client = &http.Client{
		Timeout: 15 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        20,
			MaxIdleConnsPerHost: 5,
			DialContext:         f.dialPublicAddress,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			// replacing the default policy also drops its redirect limit, so it's restored here
			if len(via) >= 10 {
				return errors.New("stopped after 10 redirects")
			}
			_, err := validateURL(req.Context(), req.URL.String())
			return err
		},
	}
	return f
}

func validateURL(ctx context.Context, rawURL string) (*url.URL, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("invalid URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("only http and https URLs are allowed")
	}
	if u.Hostname() == "" {
		return nil, fmt.Errorf("URL must include a host")
	}
	if u.User != nil {
		return nil, fmt.Errorf("URLs with credentials are not allowed")
	}
	if port := u.Port(); port != "" {
		value, err := strconv.Atoi(port)
		if err != nil || value < 1 || value > 65535 {
			return nil, fmt.Errorf("invalid URL port")
		}
	}
	if _, err := publicAddresses(ctx, u.Hostname()); err != nil {
		return nil, err
	}
	return u, nil
}

func publicAddresses(ctx context.Context, host string) ([]netip.Addr, error) {
	if ip, err := netip.ParseAddr(host); err == nil {
		if !isPublicAddress(ip) {
			return nil, fmt.Errorf("blocked private address %s", ip)
		}
		return []netip.Addr{ip}, nil
	}

	// One message for "doesn't resolve" and "resolves to a private address", without the addresses or the
	// resolver's error: these reach users, who could otherwise map the internal network through them.
	notPublic := fmt.Errorf("host %q does not resolve to a public address", host)
	addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil || len(addresses) == 0 {
		return nil, notPublic
	}
	for _, address := range addresses {
		if !isPublicAddress(address) {
			return nil, notPublic
		}
	}
	return addresses, nil
}

func isPublicAddress(address netip.Addr) bool {
	address = address.Unmap()
	if !address.IsValid() || !address.IsGlobalUnicast() || address.IsPrivate() || address.IsLoopback() ||
		address.IsLinkLocalUnicast() || address.IsLinkLocalMulticast() || address.IsUnspecified() {
		return false
	}
	for _, prefix := range blockedPrefixes {
		if prefix.Contains(address) {
			return false
		}
	}
	return true
}

func (f *Fetcher) dialPublicAddress(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	addresses, err := publicAddresses(ctx, host)
	if err != nil {
		return nil, err
	}

	dialer := net.Dialer{}
	var lastErr error
	for _, ip := range addresses {
		conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if err == nil {
			return conn, nil
		}
		lastErr = err
	}
	return nil, fmt.Errorf("connect to public address for %q: %w", host, lastErr)
}

func (f *Fetcher) getLimiter(host string) *rate.Limiter {
	f.mu.Lock()
	defer f.mu.Unlock()
	if l, ok := f.limiters[host]; ok {
		return l
	}
	// 1 request per delay interval
	var limiter *rate.Limiter
	if f.delay > 0 {
		limiter = rate.NewLimiter(rate.Every(f.delay), 1)
	} else {
		limiter = rate.NewLimiter(rate.Inf, 1)
	}
	f.limiters[host] = limiter
	return limiter
}

func (f *Fetcher) isAllowed(ctx context.Context, u *url.URL) bool {
	key := u.Scheme + "://" + u.Host
	f.mu.Lock()
	entry, ok := f.robots[key]
	if !ok {
		entry = &robotsEntry{}
		f.robots[key] = entry
	}
	f.mu.Unlock()

	entry.once.Do(func() { entry.data = f.fetchRobots(ctx, key) })
	return entry.data == nil || entry.data.TestAgent(u.Path, f.userAgent)
}

// fetchRobots fails open (nil) when robots.txt can't be fetched, and the result is kept either way, so an
// unreachable robots.txt isn't requested again for every page.
func (f *Fetcher) fetchRobots(ctx context.Context, origin string) *robotstxt.RobotsData {
	u, _ := url.Parse(origin)
	// it's a request to the host like any other, so it waits its turn
	if err := f.getLimiter(u.Host).Wait(ctx); err != nil {
		return nil
	}
	req, err := http.NewRequestWithContext(ctx, "GET", origin+"/robots.txt", nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", f.userAgent)
	resp, err := f.client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil
	}
	// by status: 2xx is parsed, 4xx allows everything, 5xx disallows everything
	data, err := robotstxt.FromStatusAndBytes(resp.StatusCode, body)
	if err != nil {
		return nil
	}
	return data
}

// Fetch GETs a page. If etag or lastModified are set (from a previous fetch), the request is
// conditional and an unchanged page comes back as 304 with no body.
func (f *Fetcher) Fetch(ctx context.Context, rawURL, etag, lastModified string) Result {
	u, err := validateURL(ctx, rawURL)
	if err != nil {
		return Result{URL: rawURL, Error: err}
	}
	if !f.isAllowed(ctx, u) {
		return Result{URL: rawURL, Error: fmt.Errorf("blocked by robots.txt")}
	}

	limiter := f.getLimiter(u.Host)
	if err := limiter.Wait(ctx); err != nil {
		return Result{URL: rawURL, Error: err}
	}

	req, err := http.NewRequestWithContext(ctx, "GET", rawURL, nil)
	if err != nil {
		return Result{URL: rawURL, Error: err}
	}
	req.Header.Set("User-Agent", f.userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	if lastModified != "" {
		req.Header.Set("If-Modified-Since", lastModified)
	}

	resp, err := f.client.Do(req)
	if err != nil {
		return Result{URL: rawURL, Error: err}
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return Result{URL: rawURL, StatusCode: resp.StatusCode, Headers: resp.Header}
	}

	// only process HTML
	ct := resp.Header.Get("Content-Type")
	if !strings.Contains(ct, "text/html") && !strings.Contains(ct, "application/xhtml") && ct != "" {
		// still allow if no content-type, but skip obvious binaries
		if strings.Contains(ct, "image/") || strings.Contains(ct, "application/pdf") {
			return Result{URL: rawURL, StatusCode: resp.StatusCode, Error: fmt.Errorf("skipped non-html content-type: %s", ct)}
		}
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20)) // 5MB limit
	if err != nil {
		return Result{URL: rawURL, StatusCode: resp.StatusCode, Error: err}
	}

	return Result{
		URL:        rawURL,
		StatusCode: resp.StatusCode,
		Body:       body,
		Headers:    resp.Header,
	}
}
