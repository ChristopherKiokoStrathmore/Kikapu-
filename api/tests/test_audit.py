"""Rule 8: the audit log is append only, enforced by a database trigger."""

import pytest
from django.db import DatabaseError, connection, transaction

from apps.core.audit import audit
from apps.core.models import AuditLog

pytestmark = pytest.mark.django_db


def test_update_and_delete_are_refused_by_the_database(event):
    row = audit(event, "test.action", table="event", record_id=event.id)
    with pytest.raises(DatabaseError), transaction.atomic():
        AuditLog.objects.filter(id=row.id).update(reason="changed")
    with pytest.raises(DatabaseError), transaction.atomic():
        AuditLog.objects.filter(id=row.id).delete()
    with pytest.raises(DatabaseError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("UPDATE core_auditlog SET reason = 'x'")
    assert AuditLog.objects.get(id=row.id).reason == ""
