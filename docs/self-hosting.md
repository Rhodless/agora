# Self-hosting

Agora is one binary and one folder. No database to install, no queue, no cache.

## Which way

| | Binary | Container |
| --- | --- | --- |
| API keys | yes | yes |
| Subscriptions | yes, those signed in on the machine | no |

Subscriptions need the vendor's tool, signed in, and a sandbox around it that containers forbid by default. Run the
binary under the account of the person who signed in to those tools.

## Docker

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
docker compose logs agora
```

The logs show a link to set up the workspace. Whoever opens it first owns the instance, so keep it to yourself.

The port is published on `127.0.0.1` only. The data is in the volume `data`. Run commands inside the container:

```sh
docker compose exec agora agora login-link
```

In a container, Agora asks for an email address and a password. To use it alone without them, put `AGORA_ALLOW_OPEN=1` in a
file named `.env` next to `compose.yaml`, then run `docker compose up -d` again. Whoever reaches the port is then the owner:
leave it published on your machine only.

## Open it to your team

Two things are needed: a sign-in, and an address.

**The sign-in** is chosen during the setup. If you started alone, turn it on in Settings, Sign-in: you give the owner an
email address and a password, and your problems stay where they are.

People then come in one of these ways:

- **By invitation.** An admin invites an address. The person opens a link that works once, for 7 days, and chooses a
  password. With a mail server, Agora sends the link. Without one, the admin passes it on.
- **By domain.** Anyone who proves an address in one of your company's domains can join. This needs a mail server, since
  the proof is a code sent by email. Public domains such as gmail.com are refused. Once in, they can choose a password in
  Settings, My account, and sign in without a code from then on.

**The address** is a reverse proxy with HTTPS in front of Agora. Start Agora with the address people will type:

```sh
agora --public-url https://agora.example.com
```

With [Caddy](https://caddyserver.com), this is the whole configuration:

```
agora.example.com {
    reverse_proxy 127.0.0.1:3400
}
```

With nginx:

```nginx
server {
    server_name agora.example.com;
    # listen and ssl_certificate lines go here

    client_max_body_size 4m;

    location / {
        proxy_pass http://127.0.0.1:3400;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Agora needs a host name of its own: it does not run under a path such as `example.com/agora`.

With Compose, put the address in a file named `.env` next to `compose.yaml`, then run `docker compose up -d` again:

```sh
AGORA_PUBLIC_URL=https://agora.example.com
```

The proxy does more than HTTPS: it holds back clients that open connections and send nothing. A server open to the internet
needs one.

**On a local network without a proxy**, `agora --host 0.0.0.0` works, and prints the address to share. Traffic is then in
clear, passwords included. Keep that for a network you trust.

Before you share an instance that uses your own subscriptions, read
[Subscriptions and teams](models.md#subscriptions-and-teams).

## Mail server

In Settings, Sign-in, the owner gives the host, port, user name, password and sender of any SMTP account, then sends a test.
Port 465 uses TLS from the start. Any other port must accept STARTTLS, or Agora refuses to send. Only a relay on the same
machine may go without. The certificate is checked against the authorities the machine trusts: to use your company's own,
install it there.

## Keep it running

On Linux, a user service in `~/.config/systemd/user/agora.service`:

```ini
[Unit]
Description=Agora

[Service]
ExecStart=%h/.local/bin/agora
Environment=AGORA_PUBLIC_URL=https://agora.example.com
Restart=on-failure

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now agora
loginctl enable-linger        # keeps it running when you sign out
```

A new instance prints its setup link in the journal: `journalctl --user -u agora`. Each restart makes a new one, until
someone has used it.

Agora stops cleanly on `SIGTERM`: it stops the agents, then closes. An answer that was cut says so and can be asked
again.

## Back up

Everything is in [the data folder](configuration.md#the-data-folder). The simplest backup is to stop Agora and copy that
folder. While it runs, let SQLite make the copy:

```sh
sqlite3 agora.db ".backup 'agora-backup.db'"
cp secret.key /somewhere/else/
```

`secret.key` opens the API keys and the mail password kept in the database. Without it they are lost and have to be typed
again; the rest of the database stays readable. Store it apart from the database if you can: a backup that holds both
gives away your keys.

To restore, put `agora.db` and `secret.key` back in the folder and start Agora.

## Update

Run the installer again, or `docker compose pull && docker compose up -d`. Then restart. The database is brought up to
date when the server starts, and an older version may not read it afterwards: back up first.

[CHANGELOG.md](../CHANGELOG.md) says what changed.

## Locked out

On the machine that runs Agora:

```sh
agora login-link                    # for the owner
agora login-link ada@example.com    # for someone else
```

It prints a link that works once, for 7 days, to choose a new password. If you started the server with `--data-dir`,
`--port` or `--public-url`, pass the same ones here.
