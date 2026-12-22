import pytest
from django.core.management import call_command

from apps.accounts.models import Staff

pytestmark = pytest.mark.django_db


def test_seed_demo_runs_and_staff_sign_in_by_phone_number():
    call_command("seed_demo", households=5, guests=2, live=True)
    staff = Staff.objects.get(display_name="Samuel Mutua")
    assert staff.staff_code == "+254700000401"
    assert staff.role == "admin"
