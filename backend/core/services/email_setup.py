"""Existing staff can add a missing email from their own profile after login."""
from core.models.accounts import User


EMAIL_SETUP_ROLES = frozenset({User.Role.CHO, User.Role.PHARMACIST, User.Role.OPD, User.Role.BHC})


def email_setup_pending(user):
    return user.email_verification_deferred and user.role in EMAIL_SETUP_ROLES and not user.email.strip()


def may_defer_email_verification(user, channel=None):
    # An explicit SMS request must still require its verification code.
    # Unknown channels must reach the normal validation rather than bypass it.
    return email_setup_pending(user) and channel in (None, "email")
