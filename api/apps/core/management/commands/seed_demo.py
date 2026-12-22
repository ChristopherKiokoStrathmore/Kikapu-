"""Demo data for local work, CI and the dress rehearsal. Example names only; phone numbers are not real.

python manage.py seed_demo --households 300 --guests 600 --children --live
"""

import random
import uuid
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.accounts.models import ROLE_GROUPS, Device, Role, Staff
from apps.core.context import Ctx
from apps.core.models import Event
from apps.core.timeutil import now, today
from apps.core.uuid7 import uuid7
from apps.guests.models import SlipBook
from apps.guests.services import register_guest
from apps.registry.normalise import normalise_phone
from apps.registry.services import create_household
from apps.stock.models import BasketKind, Recipe, StockItem
from apps.stock.services import record_counts, seed_defaults

FIRST = [
    "Mary",
    "John",
    "Kevin",
    "Grace",
    "Peter",
    "Faith",
    "James",
    "Esther",
    "David",
    "Ruth",
    "Joseph",
    "Mercy",
    "Daniel",
    "Joy",
    "Samuel",
    "Agnes",
    "Brian",
    "Lucy",
    "Dennis",
    "Ann",
    "Paul",
    "Jane",
    "Victor",
    "Rose",
    "Collins",
    "Purity",
    "Moses",
    "Caroline",
    "Eric",
    "Naomi",
]
SURNAMES = [
    "Wanjiru",
    "Mutua",
    "Otieno",
    "Kamau",
    "Wambui",
    "Ochieng",
    "Njoroge",
    "Achieng",
    "Kiprop",
    "Chebet",
    "Mwangi",
    "Atieno",
    "Kariuki",
    "Akinyi",
    "Mutiso",
    "Nyambura",
    "Odhiambo",
    "Wairimu",
    "Kiplagat",
    "Muthoni",
    "Omondi",
    "Jeptoo",
    "Kimani",
    "Adhiambo",
    "Barasa",
    "Nekesa",
    "Wekesa",
    "Makena",
    "Gitau",
    "Kendi",
]
AREAS = ["Kasarani", "Roysambu", "Githurai", "Zimmerman", "Kahawa West", "Mwiki", "Clay City", "Lucky Summer"]
DEMO_PIN = "1234"
DEVICES = [(f"Desk {n}", f"D{n}") for n in range(1, 7)] + [
    ("Lorry 1", "L1"),
    ("Lorry 2", "L2"),
    ("Gate 1", "G1"),
    ("Admin 1", "A1"),
    ("Spare 1", "S1"),
    ("Spare 2", "S2"),
]
STAFF = [
    ("0700000101", "Grace Wambui", Role.DESK, True),
    ("0700000102", "Peter Kamau", Role.DESK, False),
    ("0700000103", "Faith Achieng", Role.DESK, False),
    ("0700000104", "James Mwangi", Role.DESK, True),
    ("0700000105", "Esther Chebet", Role.DESK, False),
    ("0700000106", "David Kiprop", Role.DESK, False),
    ("0700000201", "Brian Otieno", Role.LORRY, False),
    ("0700000202", "Lucy Njoroge", Role.LORRY, False),
    ("0700000301", "Ruth Kariuki", Role.GATE, True),
    ("0700000401", "Samuel Mutua", Role.ADMIN, False),
    ("0700000501", "Joseph Kariuki", Role.DEVELOPER, False),
]


class Command(BaseCommand):
    help = "Create a demo event with phones, staff (PIN 1234), households, guests and a stock delivery."

    def add_arguments(self, parser):
        parser.add_argument("--households", type=int, default=40)
        parser.add_argument("--guests", type=int, default=20)
        parser.add_argument("--children", action="store_true")
        parser.add_argument("--live", action="store_true", help="Leave the event live")
        parser.add_argument("--seed", type=int, default=25)
        parser.add_argument("--name", default="Demo food day")

    def handle(self, *args, **options):
        rng = random.Random(options["seed"])
        with transaction.atomic():
            event = Event.objects.create(name=options["name"], date=today(), status=Event.Status.LIVE)
            seed_defaults(event)
            devices = {
                label: Device.objects.create(event=event, label=label, short_code=code)
                for label, code in DEVICES
            }
            staff = {code: self._staff(event, code, name, role, deacon) for code, name, role, deacon in STAFF}
        desks = [staff[f"070000010{n}"] for n in range(1, 7)]

        made = 0
        phones_used: set[str] = set()
        for index in range(options["households"]):
            desk = desks[index % len(desks)]
            device = devices[f"Desk {index % 6 + 1}"]
            ctx = Ctx(event=event, staff=desk, device=device, at=now())
            last = rng.choice(SURNAMES)
            size = rng.choices([1, 2, 3, 4, 5, 6, 7, 8, 9], weights=[6, 10, 14, 18, 16, 12, 9, 6, 4])[0]
            people = []
            phone = self._phone(rng, phones_used)
            for p in range(size):
                if p < 2:
                    kind = "adult"
                elif options["children"] and rng.random() < 0.6:
                    kind = "child"
                else:
                    kind = "youth" if rng.random() < 0.5 else "adult"
                people.append(
                    {
                        "id": str(uuid7()),
                        "full_name": f"{rng.choice(FIRST)} {last}",
                        "kind": kind,
                        "phone": phone if p == 0 else "",
                    }
                )
            church_id = index % 25 == 24
            payload = {
                "id": str(uuid7()),
                "key_type": "church_id" if church_id else "phone",
                "key": f"{device.short_code}-{index:03d}" if church_id else phone,
                "people": people,
            }
            create_household(ctx, payload)
            made += 1

        guests = options["guests"]
        if guests:
            SlipBook.objects.create(event=event, first_number=1, last_number=guests + 200, stamped_by="Demo")
            gate = staff["0700000301"]
            for slip in range(1, guests + 1):
                ctx = Ctx(event=event, staff=gate, device=devices["Gate 1"], at=now())
                has_phone = rng.random() < 0.6
                register_guest(
                    ctx,
                    {
                        "id": str(uuid.uuid4()),
                        "slip_number": slip,
                        "name": f"{rng.choice(FIRST)} {rng.choice(SURNAMES)}",
                        "area": rng.choice(AREAS),
                        "phone": self._phone(rng, phones_used) if has_phone else "",
                        "sms_consent": rng.random() < 0.7 if has_phone else False,
                    },
                )

        self._deliver(event, staff["0700000401"], devices["Admin 1"], guests)
        if not options["live"]:
            Event.objects.filter(id=event.id).update(status=Event.Status.SETUP)
        self.stdout.write(
            self.style.SUCCESS(f"Created {event.name} ({event.id}): {made} households, {guests} guests.")
        )
        self.stdout.write(
            "Staff phone numbers (PIN 1234 for all, demo only): "
            + ", ".join(f"{c} {r}" for c, _, r, _ in STAFF)
        )
        self.stdout.write("Phone labels: " + ", ".join(label for label, _ in DEVICES))

    def _staff(self, event, phone, name, role, deacon) -> Staff:
        code = normalise_phone(phone)
        user = get_user_model().objects.create(
            username=f"staff-{event.id.hex[:8]}-{code.lstrip('+')}", first_name=name
        )
        user.set_unusable_password()
        user.save()
        group, _ = Group.objects.get_or_create(name=ROLE_GROUPS[role])
        user.groups.add(group)
        staff = Staff(
            user=user, event=event, staff_code=code, display_name=name, role=role, is_named_deacon=deacon
        )
        staff.set_pin(DEMO_PIN)
        staff.save()
        return staff

    def _phone(self, rng, used: set[str]) -> str:
        while True:
            phone = f"+2547000{rng.randint(0, 99999):05d}"
            if phone not in used:
                used.add(phone)
                return phone

    def _deliver(self, event, admin, device, guests: int) -> None:
        from apps.registry.models import Household

        standard = Household.objects.filter(event=event, basket_size="standard").exclude(size=0).count()
        large = Household.objects.filter(event=event, basket_size="large").count()
        counts = []
        for item in StockItem.objects.filter(event=event):
            need = 0
            for size, number in (
                (BasketKind.STANDARD, standard + large),
                (BasketKind.LARGE, large),
                (BasketKind.GUEST, guests),
            ):
                recipe = Recipe.objects.filter(event=event, size=size, item=item).first()
                need += (recipe.quantity if recipe else 0) * number
            counts.append({"item_id": item.id, "quantity": int(need * 1.1) + 10})
        ctx = Ctx(event=event, staff=admin, device=device, at=now() - timedelta(minutes=1))
        record_counts(
            ctx, {"id": str(uuid7()), "kind": "delivery", "counts": counts, "second_signer": "Demo signer"}
        )
