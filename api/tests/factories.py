import factory
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.utils import timezone

from apps.accounts.models import Device, Staff
from apps.core.models import Event

PIN = "2468"


class EventFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Event

    name = "Christmas food day"
    date = factory.LazyFunction(timezone.localdate)
    status = Event.Status.LIVE


class UserFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = get_user_model()

    username = factory.Sequence(lambda n: f"staff-user-{n}")


class DeviceFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Device

    event = factory.SubFactory(EventFactory)
    label = factory.Sequence(lambda n: f"Phone {n}")
    short_code = factory.Sequence(lambda n: f"P{n % 100}")


class StaffFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = Staff

    user = factory.SubFactory(UserFactory)
    event = factory.SubFactory(EventFactory)
    staff_code = factory.Sequence(lambda n: f"+25471{n:07d}")
    display_name = factory.Sequence(lambda n: f"Staff {n}")
    role = "desk"
    pin_hash = factory.LazyFunction(lambda: make_password(PIN))
