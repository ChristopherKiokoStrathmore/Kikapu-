from .base import *

DEBUG = False
ALLOWED_HOSTS = ["*"]
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]  # fast PIN hashing in tests only
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "kikapu-tests"}}
REST_FRAMEWORK = {
    **REST_FRAMEWORK,
    "DEFAULT_THROTTLE_RATES": {
        "pin_ip": "1000/min",
        "pin_staff": "1000/min",
        "actions": "10000/min",
        "guests": "10000/min",
    },
}
SENTRY_DSN = ""
AT_USERNAME = "sandbox"
