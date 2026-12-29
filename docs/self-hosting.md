# Self-hosting

Agora runs best [where you work](../README.md). Put it on a server to reach it from your phone, or to let a debate go on while
your computer sleeps. It is still for one person: there is no account and no password.

## With Docker

```sh
curl -fsSLO https://github.com/Rhodless/agora/raw/main/compose.yaml
docker compose up -d
```

Open `http://localhost:3400`. The image holds the tools of the five plans, which you sign in to from the settings of the app.
From a terminal, it is one of these, after `docker compose exec agora`:

```sh
claude auth login
codex login --device-auth
agy login --no-browser
muse login
grok login --device-auth
```

`docker compose exec agora agora doctor` says what is ready. If it finds no sandbox and the server runs Ubuntu 24.04 or later, write
`AGORA_APPARMOR=crun` in a file named `.env` next to `compose.yaml`, then run `docker compose up -d` again.

To build the image yourself: `docker build --tag agora .`, then `AGORA_IMAGE=agora` in `.env`.

## From anywhere

Agora believes whoever reaches its port, so it is published on `127.0.0.1` alone. Put something in front that checks who comes
in, as [Configuration](configuration.md#behind-a-proxy) explains, and write the name people type in `.env`:

```sh
AGORA_HOST_NAMES=agora.example.com
```

## What `compose.yaml` allows

Each tool runs in a [sandbox](security.md#the-sandbox) inside the container, which keeps it away from your questions and from the
sign-ins of the others. Docker forbids a container to make one, so `compose.yaml` lifts its filters on system calls, on
`/proc` and of AppArmor. In exchange, nothing in the container is root, can become it, or holds any capability.

Kubernetes wants the same, said its own way:

```yaml
spec:
  hostUsers: false
  securityContext:
    runAsNonRoot: true
    fsGroup: 10001
    seccompProfile: { type: Unconfined }
    # Unconfined, unless the nodes run Ubuntu 24.04 or later.
    appArmorProfile: { type: Localhost, localhostProfile: crun }
  containers:
    - name: agora
      securityContext:
        procMount: Unmasked
        allowPrivilegeEscalation: false
        capabilities: { drop: [ALL] }
```

Run one copy only, and probe `/` with `localhost` as `Host`.

## Keep and update

| Volume | |
| --- | --- |
| `/data` | [Your questions](configuration.md#the-data-folder), and the key that seals your API keys. Back it up |
| `/home/agora` | Who is signed in to each tool. Lose it and you sign in again |

`docker compose pull && docker compose up -d` updates Agora and the tools together: they do not update themselves.
