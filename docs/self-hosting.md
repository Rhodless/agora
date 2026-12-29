# Self-hosting

Agora runs best [where you work](../README.md). Put it on a server to reach it from your phone, or to let a debate go on while
your computer sleeps. It is still for one person: there is no account and no password.

## With Docker

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Open `http://localhost:3400`, then [sign in to your plans](models.md#the-plans-you-already-pay-for) from the settings: the image
holds the five vendors' tools. `docker compose exec agora agora doctor` says what is ready.

If it says that there is no sandbox, the server is likely on Ubuntu 24.04: write `AGORA_APPARMOR=crun` in a file named `.env` next to
`compose.yaml`, then run `docker compose up -d` again.

The first start builds the image on your machine, for x86-64 or ARM, and takes several minutes. No image is published: it holds the
vendors' own programs, which each of them hands out itself.

## From anywhere

Agora believes whoever reaches its port, so it is published on `127.0.0.1` alone. Put something in front that checks who comes
in, as [Configuration](configuration.md#behind-a-proxy) explains, and write the name people type in `.env`:

```sh
AGORA_HOST_NAMES=agora.example.com
```

## What `compose.yaml` allows

Each tool runs in a [sandbox](security.md#the-sandbox) inside the container, which closes the data folder and the sign-ins of the
others to it. It does not close the network: until `AGORA_HOST_NAMES` holds a public name, a tool that a web page talks into it can
read your questions at `localhost`.

Docker does not let a container make a sandbox, so `compose.yaml` lifts its filters on system calls, on `/proc` and of AppArmor.
In exchange, nothing in the container is root, can become it, or holds any capability.

Kubernetes wants the same, said its own way. This needs version 1.33 or later:

```yaml
spec:
  hostUsers: false
  # A Service named `agora` would set AGORA_PORT.
  enableServiceLinks: false
  securityContext:
    runAsNonRoot: true
    fsGroup: 10001
    # The first time only: later, it would open the sign-ins to the group.
    fsGroupChangePolicy: OnRootMismatch
    seccompProfile: { type: Unconfined }
    # On Ubuntu 24.04. Elsewhere: { type: Unconfined }
    appArmorProfile: { type: Localhost, localhostProfile: crun }
  containers:
    - name: agora
      securityContext:
        procMount: Unmasked
        allowPrivilegeEscalation: false
        capabilities: { drop: [ALL] }
```

Run one copy only, and probe `/` with `localhost` as `Host`. Agora believes whoever reaches its port here too: a `NetworkPolicy`
that lets in nobody but your proxy is part of the installation. Have it close your own services to the pod as well, since the
tools read the web, then try them over IPv6: every pod has such an address, and a cluster made for IPv4 does not filter it.

## Keep and update

| Volume | |
| --- | --- |
| `/data` | [Your questions](configuration.md#the-data-folder), and the key that seals your API keys. Back it up |
| `/home/agora` | Who is signed in to each tool. Lose it and you sign in again |

`docker compose build --pull --no-cache && docker compose up -d` updates Agora and the tools together: they do not update themselves.
