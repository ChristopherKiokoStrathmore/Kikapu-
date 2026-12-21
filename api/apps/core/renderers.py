from django.utils import timezone
from rest_framework.renderers import JSONRenderer


class KikapuJSONRenderer(JSONRenderer):
    """Every JSON response carries server_time, so phones can correct their clocks."""

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, dict) and "server_time" not in data:
            data = {**data, "server_time": timezone.localtime().isoformat()}
        return super().render(data, accepted_media_type, renderer_context)
