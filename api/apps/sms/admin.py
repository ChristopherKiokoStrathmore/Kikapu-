from django.contrib import admin

from .models import SmsOutbox


@admin.register(SmsOutbox)
class SmsOutboxAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "provider_id", "sent_at", "event")
    list_filter = ("status",)
    exclude = ("phone",)
