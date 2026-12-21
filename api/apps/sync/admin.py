from django.contrib import admin

from .models import ClientAction


@admin.register(ClientAction)
class ClientActionAdmin(admin.ModelAdmin):
    list_display = ("id", "type", "status", "device", "staff", "seq", "received_at")
    list_filter = ("type", "status")

    def has_change_permission(self, request, obj=None):
        return False
