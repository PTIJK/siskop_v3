# Tenant domain DNS setup

NexKop production uses `nexkop.id` and `*.nexkop.id`. Cloudflare proxies both to Hostinger. The origin certificate must cover the apex and wildcard, and Cloudflare should validate that certificate in Full (strict) mode.

To verify a workspace, open its `https://<slug>.nexkop.id/login` URL, then check `/api/workspace` on the same host for its slug. The main site's release ID is available at `https://nexkop.id/release.json`.

`pm.nexkop.id` uses separate project-management routing. Preserve its DNS entry and the zone's email records when changing the NexKop wildcard.
