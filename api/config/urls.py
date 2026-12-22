from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from django_otp.admin import OTPAdminSite
from drf_spectacular.views import SpectacularAPIView

from apps.accounts import views as accounts
from apps.core import system
from apps.core import views as core
from apps.guests import views as guests
from apps.handout import views as handout
from apps.registry import views as registry
from apps.reports import views as reports
from apps.sms import views as sms
from apps.stock import views as stock
from apps.sync import views as sync

if settings.ADMIN_REQUIRE_OTP:
    # Django admin needs a TOTP code as well as a password. Staff PINs never sign in here.
    admin.site.__class__ = OTPAdminSite
admin.site.site_header = "Kikapu administration"
admin.site.site_title = "Kikapu"

api = [
    path("healthz", core.HealthView.as_view()),
    # developer only (apps/core/system.py)
    path("system/status", system.StatusView.as_view()),
    path("system/sessions", system.SessionsView.as_view()),
    path("system/sessions/<int:session_id>/end", system.EndSessionView.as_view()),
    path("system/devices/<uuid:device_id>/block", system.BlockDeviceView.as_view()),
    path("system/devices/<uuid:device_id>/unblock", system.UnblockDeviceView.as_view()),
    path("system/edit-unlock", system.EditUnlockView.as_view()),
    path("system/export/audit.csv", system.AuditCsvView.as_view()),
    path("system/export/handouts.csv", system.HandoutsCsvView.as_view()),
    path("system/backup.json", system.BackupView.as_view()),
    path(
        "schema",
        SpectacularAPIView.as_view(authentication_classes=[], permission_classes=[]),
        name="schema",
    ),
    # sign-in
    path("auth/pin", accounts.PinLoginView.as_view()),
    path("auth/logout", accounts.LogoutView.as_view()),
    path("auth/pin/change", accounts.ChangePinView.as_view()),
    # offline engine
    path("sync", sync.SyncView.as_view()),
    path("actions", sync.ActionsView.as_view()),
    # event
    path("event", core.EventView.as_view()),
    path("event/settings", core.EventSettingsView.as_view()),
    path("event/phase", core.EventPhaseView.as_view()),
    path("event/preview", stock.CutoffPreviewView.as_view()),
    path("event/practice", core.PracticeView.as_view()),
    path("practice/load", core.PracticeLoadView.as_view()),
    path("practice/wipe", core.PracticeWipeView.as_view()),
    # registry and review
    path("households/search", registry.HouseholdSearchView.as_view()),
    path("households/<uuid:household_id>", registry.HouseholdDetailView.as_view()),
    path("households/<uuid:household_id>/confirm-size", registry.ConfirmSizeView.as_view()),
    path("review", registry.ReviewView.as_view()),
    path("flags/<uuid:flag_id>/resolve", registry.FlagResolveView.as_view()),
    # stock
    path("stock", stock.StockView.as_view()),
    path("stock/recipes", stock.RecipesView.as_view()),
    path("stock/counts", stock.StockCountsView.as_view()),
    path("ink", stock.InkView.as_view()),
    # gate and guests
    path("board", guests.BoardView.as_view()),
    path("guests", guests.GuestCreateView.as_view()),
    path("guests/purge", guests.GuestPurgeView.as_view()),
    path("gate/close", guests.GateCloseView.as_view()),
    path("gate/reopen", guests.GateReopenView.as_view()),
    # handouts and conflicts
    path("handouts/<uuid:handout_id>/void", handout.HandoutVoidView.as_view()),
    path("conflicts", handout.ConflictListView.as_view()),
    path("conflicts/<uuid:conflict_id>/resolve", handout.ConflictResolveView.as_view()),
    # people and phones
    path("deacons", accounts.DeaconListView.as_view()),
    path("devices", accounts.DeviceListView.as_view()),
    path("devices/<uuid:device_id>/revoke", accounts.DeviceRevokeView.as_view()),
    path("devices/<uuid:device_id>/release", accounts.DeviceReleaseView.as_view()),
    path("staff", accounts.StaffListView.as_view()),
    path("staff/<int:staff_id>/unlock", accounts.StaffUnlockView.as_view()),
    path("staff/<int:staff_id>", accounts.StaffEditView.as_view()),
    path("staff/<int:staff_id>/revoke", accounts.StaffRevokeView.as_view()),
    path("staff/<int:staff_id>/reactivate", accounts.StaffReactivateView.as_view()),
    path("staff/<int:staff_id>/reset-pin", accounts.StaffResetPinView.as_view()),
    path("audit", core.AuditLogView.as_view()),
    # exports and reports
    path("exports/fallback.pdf", reports.FallbackPdfView.as_view()),
    path("reports/summary", reports.SummaryView.as_view()),
    path("reports/donor.xlsx", reports.DonorWorkbookView.as_view()),
    path("reports/internal.xlsx", reports.InternalWorkbookView.as_view()),
    path("reports/summary.pdf", reports.SummaryPdfView.as_view()),
    # texts, after the day
    path("sms/outbox", sms.OutboxView.as_view()),
    path("sms/outbox/build", sms.OutboxBuildView.as_view()),
    path("sms/outbox/send", sms.OutboxSendView.as_view()),
]

urlpatterns = [
    path("api/v1/", include(api)),
    path(settings.ADMIN_PATH, admin.site.urls),
]

handler404 = "apps.core.errors.json_404"
handler500 = "apps.core.errors.json_500"
