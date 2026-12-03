"""Local network addresses for development; production hosts stay explicit."""

import socket


def local_development_hosts():
    hosts = {"localhost", "127.0.0.1", "[::1]"}
    for name in {socket.gethostname(), socket.getfqdn()}:
        if not name:
            continue
        hosts.add(name.lower())
        try:
            addresses = socket.getaddrinfo(name, None, socket.AF_INET)
        except OSError:
            continue
        hosts.update(address[4][0] for address in addresses)
    return sorted(hosts)
