from django.contrib import admin

from .models import Conflict, Handout


@admin.register(Handout)
class HandoutAdmin(admin.ModelAdmin):
    """Read only here: voiding goes through the API so it is audited."""

    list_display = (
        "id",
        "household",
        "guest_slip_number",
        "basket_size",
        "device",
        "staff",
        "handed_at_device",
        "voided_at",
    )
    list_filter = ("basket_size", "source", "event")

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Conflict)
class ConflictAdmin(admin.ModelAdmin):
    list_display = ("household", "losing_device", "losing_time", "status", "resolved_by")
    list_filter = ("status",)
    readonly_fields = ("winning_handout", "losing_action_id", "losing_device", "losing_staff", "losing_time")
