"""Read-only, process-local keyring for the sandboxed Vibe app server."""
from pathlib import Path
import socket
from threading import Lock
from keyring.backend import KeyringBackend
from keyring.errors import KeyringError, PasswordDeleteError


class SessionKeyring(KeyringBackend):
    priority = 1

    def __init__(self):
        super().__init__()
        self.lock = Lock()
        self.value = None

    def get_password(self, service, username):
        if (service, username) != ("ai.mistral.vibe", "MISTRAL_API_KEY"):
            return None
        with self.lock:
            if self.value is None:
                try:
                    with socket.socket(socket.AF_UNIX) as peer:
                        peer.settimeout(12)
                        peer.connect(str(Path(__file__).with_name("login")))
                        with peer.makefile("rb") as stream:
                            self.value = stream.read().decode("utf-8")
                except OSError:
                    self.value = ""
            return self.value or None

    def set_password(self, service, username, password):
        raise KeyringError("Manage your login in desktop Vibe")

    def delete_password(self, service, username):
        raise PasswordDeleteError("Manage your login in desktop Vibe")
