from django.contrib import admin

from .models import Flag, Household, Person


class PersonInline(admin.TabularInline):
    model = Person
    extra = 0
    fields = ("full_name", "kind", "phone", "parent1_name", "parent2_name")


@admin.register(Household)
class HouseholdAdmin(admin.ModelAdmin):
    list_display = (
        "display_name",
        "key",
        "key_type",
        "size",
        "basket_size",
        "status",
        "merged_into",
        "device",
    )
    list_filter = ("status", "basket_size", "key_type", "event")
    search_fields = ("display_name", "key")
    inlines = (PersonInline,)
    raw_id_fields = ("shares_phone_with", "merged_into", "size_confirmed_by", "registered_by", "device")


@admin.register(Flag)
class FlagAdmin(admin.ModelAdmin):
    list_display = ("type", "status", "resolution", "household", "person", "resolved_by", "resolved_at")
    list_filter = ("type", "status", "resolution")
    raw_id_fields = ("household", "person", "resolved_by")
