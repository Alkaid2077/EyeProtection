import os
import ssl
from functools import lru_cache

import certifi


@lru_cache
def outbound_ssl_context() -> ssl.SSLContext:
    """Build a verified CA bundle from system, certifi, and platform CA files."""
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=certifi.where())
    for variable in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"):
        path = os.getenv(variable, "").strip()
        if path and os.path.isfile(path):
            context.load_verify_locations(cafile=path)
    return context
