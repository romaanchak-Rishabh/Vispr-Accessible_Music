"""GET /api/ping - health check for Vercel serverless."""

from _security import cors_headers, empty_response, json_response, reject_disallowed_origin


def app(environ, start_response):
    cors = cors_headers(environ, methods="GET, OPTIONS", headers="Content-Type, X-Auth-Token")
    if environ.get("REQUEST_METHOD") == "OPTIONS":
        status, headers, body = empty_response(204, cors=cors)
        start_response(status, headers)
        return [body]
    if reject_disallowed_origin(environ):
        status, headers, body = json_response(403, {"error": "origin not allowed"}, cors=cors)
        start_response(status, headers)
        return [body]
    status, headers, body = json_response(200, {"ok": True}, cors=cors)
    start_response(status, headers)
    return [body]