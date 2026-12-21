from django.contrib import admin

from .models import Guest, SlipBook


@admin.register(Guest)
class GuestAdmin(admin.ModelAdmin):
    list_display = ("slip_number", "registered_at", "served_at", "left_at", "sms_consent", "delete_after")
    list_filter = ("sms_consent", "event")


@admin.register(SlipBook)
class SlipBookAdmin(admin.ModelAdmin):
    list_display = ("first_number", "last_number", "stamped_by", "printed_at", "event")
