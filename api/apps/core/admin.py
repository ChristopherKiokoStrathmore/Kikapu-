from django.contrib import admin

from .models import AuditLog, ChangeLog, Event


@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    list_display = ("name", "date", "status", "phase", "handout_started_at", "gate_closed_at")
    list_filter = ("status",)
    readonly_fields = ("hash_secret", "created_at", "updated_at")


class ReadOnlyAdmin(admin.ModelAdmin):
    """Logs are evidence: nobody edits or deletes them from the admin."""

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(AuditLog)
class AuditLogAdmin(ReadOnlyAdmin):
    list_display = ("at", "action", "table", "record_id", "actor_staff", "device", "reason")
    list_filter = ("action", "table")
    search_fields = ("record_id", "reason")
    date_hierarchy = "at"


@admin.register(ChangeLog)
class ChangeLogAdmin(ReadOnlyAdmin):
    list_display = ("id", "entity", "entity_id", "op", "created_at")
    list_filter = ("entity", "op")
