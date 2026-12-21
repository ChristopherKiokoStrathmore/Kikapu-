from django.contrib import admin

from .models import Recipe, StockCount, StockItem


@admin.register(StockItem)
class StockItemAdmin(admin.ModelAdmin):
    list_display = ("name", "unit", "sort_order", "event")


@admin.register(Recipe)
class RecipeAdmin(admin.ModelAdmin):
    list_display = ("size", "item", "quantity", "event")
    list_filter = ("size", "event")


@admin.register(StockCount)
class StockCountAdmin(admin.ModelAdmin):
    list_display = (
        "item",
        "kind",
        "quantity",
        "counted_at",
        "counted_by",
        "second_signer",
        "delivery_note_ref",
    )
    list_filter = ("kind", "event")
