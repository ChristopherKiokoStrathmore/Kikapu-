from django.contrib import admin

from .models import Device, DeviceSession, Staff


@admin.register(Staff)
class StaffAdmin(admin.ModelAdmin):
    list_display = (
        "staff_code",
        "display_name",
        "role",
        "is_named_deacon",
        "own_household",
        "active",
        "locked_until",
    )
    list_filter = ("role", "is_named_deacon", "active", "event")
    search_fields = ("staff_code", "display_name")
    readonly_fields = ("pin_hash", "failed_tries", "created_at", "updated_at")
    raw_id_fields = ("user", "own_household")
    actions = ("unlock",)

    @admin.action(description="Unlock the selected staff")
    def unlock(self, request, queryset):
        queryset.update(failed_tries=0, locked_until=None)


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = (
        "label",
        "short_code",
        "event",
        "install_id",
        "last_sync_at",
        "outbox_pending",
        "app_version",
        "revoked",
    )
    list_filter = ("event", "revoked")
    readonly_fields = ("last_sync_at", "last_cursor", "outbox_pending", "app_version")


@admin.register(DeviceSession)
class DeviceSessionAdmin(admin.ModelAdmin):
    list_display = ("staff", "device", "started_at", "ends_at", "revoked_at")
    readonly_fields = ("token_hash",)
