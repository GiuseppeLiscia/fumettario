"""Intestazioni di sicurezza su tutte le risposte (middleware ASGI, senza dipendenze)."""
HEADERS = [
    (b"x-content-type-options", b"nosniff"),  # il browser non deve «indovinare» il tipo dei file
    (b"x-frame-options", b"SAMEORIGIN"),  # la pagina non può essere incorniciata da altri siti
    (b"referrer-policy", b"same-origin"),  # gli indirizzi non vengono comunicati ad altri siti
]


class SecurityHeaders:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                present = {name.lower() for name, _ in message.get("headers", [])}
                extra = [(n, v) for n, v in HEADERS if n not in present]
                message = {**message, "headers": list(message.get("headers", [])) + extra}
            await send(message)

        await self.app(scope, receive, send_with_headers)