#!/usr/bin/env python3
"""Checks the Helm chart that `aspire publish` generates from the AppHost graph.

`helm lint` checks the chart's form, not ADR-055: a chart with a leaked build
step, a second replica or a rolling update renders and lints clean, and the
defect shows only on the cluster. So the chart is rendered with a values
fixture in which every image is pinned by a synthetic digest, and each rendered
workload is checked against the rules of the production chart:

- the workloads are exactly the four MVP services, Auction, the auction bot,
  the support bot, Mini App, Achievements and the public entry tunnel, nothing
  else;
- every service runs one replica with the Recreate strategy and no rollingUpdate
  block, which the Kubernetes API rejects next to Recreate;
- the tunnel (ADR-090), Mini App (ADR-090) and Achievements (ADR-077, addendum
  2026-10-26) run one replica only where the environment's values set
  `enabled.<key>: true`, and none without the key: the chart is rendered
  with every switch off, with every switch on, and with cloudflared on but
  Mini App off, and the count is a `!!int`-tagged scalar, because a plain
  template in a number field is quoted by the generator and a quoted count is
  rejected by the Kubernetes API while helm stays silent;
- the tunnel passes only exact `hostname + path` pairs from values: the
  screen host with `^/screen/` to Auction's rendered `http` Service port and,
  only while `enabled.mini_app` is true, the app host with `^/app/` to
  Mini App's rendered `http` Service port; everything else (cross pairs,
  `/health`, gRPC) falls to 404, turning app off leaves the screen route and
  its SSE intact, the pod rolls when the rendered rules change, and its token
  never appears in the pod spec, as `--token` or as an inline TUNNEL_TOKEN:
  it comes from the Secret through envFrom;
- every image comes from values as `@sha256:<64 hex>`, not a tag;
- the auction, support and Mini App workloads run the hub bot's image,
  character for character: one package serves every surface (ADR-064, item 18;
  ADR-068, item 1; ADR-090), and an image of its own would let the workloads
  drift apart under one name;
- Mini App runs its own command without long polling, gets the read-only
  snapshot from an external Secret mounted read-only at REWIND_SNAPSHOT_PATH,
  carries a revision annotation for pod rolls, and the snapshot Secret is not
  rendered by the chart;
- the pod runs as non-root and the container has resource limits;
- the pod template carries checksums of the service's ConfigMap and Secret:
  the service reads them through envFrom, and without the checksums a values
  change or a rollback would not roll the pod;
- every service has liveness and readiness probes of its form: gRPC ones for
  the gRPC services; for Auction an HTTP readiness path and TCP startup and
  liveness, because its readiness path answers 503 while the database is down
  and a liveness on it would restart the pod in a loop; for the tunnel TCP
  only, because its `/ready` answers 200 only while Cloudflare is reachable,
  and a readiness on it would hold `helm --wait` of the whole release hostage
  to that network, while no Service routes to the tunnel. The three bots have no
  health endpoint and are the named exceptions;
- every secret in the chart's own values.yaml is empty: secrets are parameters
  without values, and the ops repository supplies them per environment;
- the one non-service workload is the JetStream topology Job: a pre-install and
  pre-upgrade Helm hook, because the services bind to their durables at start
  and a post-hook would wait for pods that never get ready without it. Its
  image is pinned by digest, it runs as non-root with limits and never
  restarts in place, and every object it reads is rendered as a hook of the
  same events with a lower weight: a pre-hook runs before the release's own
  objects exist, and Helm creates the hooks of one event in weight order.
  Equal weights fall back to Helm's kind order, which happens to put
  ConfigMap and Secret before Job; the rule states the order instead of
  leaning on that.

The fixture proves that the chart carries a digest through, not that a digest
is real: real digests live in the ops repository (ADR-055).

Usage:
  check-chart.py <chart-dir> <values-fixture>   render with helm, then check
  check-chart.py --rendered <dir>               check an already rendered tree
  check-chart.py --rendered-enabled <dir>       the same, with every switched workload enabled
  check-chart.py --rendered-without-app <dir>   the same, with cloudflared on and Mini App off
  check-chart.py --values <values.yaml>         check the chart's own values only
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

WORKLOADS = {"identity", "meetups", "notifications", "hub-bot", "auction", "auction-bot", "support-bot", "mini-app", "achievements", "cloudflared"}
# Workloads an environment switches on with `enabled.<key>: true` in its values.
SWITCHED = {"cloudflared": "cloudflared", "achievements": "achievements", "mini-app": "mini_app"}
TUNNEL = "cloudflared"
TUNNEL_RULES = "cloudflared-ingress"
TUNNEL_ORIGIN = "auction-service"
MINI_APP = "mini-app"
MINI_APP_ORIGIN = "mini-app-service"
MINI_APP_PORT = "8080"
MINI_APP_HEALTH_PATH = "/health"
SCREEN_PATH = "^/screen/"
APP_PATH = "^/app/"
SCREEN_HOSTNAME = "screen.example.org"
APP_HOSTNAME = "app.example.org"
SNAPSHOT_SECRET = "mini-app-rewind-snapshot"
SNAPSHOT_MOUNT = "/etc/mini-app/rewind"
SNAPSHOT_PATH = "/etc/mini-app/rewind/snapshot.json"
SNAPSHOT_REVISION_ANNOTATION = "rewind.solguficky/snapshot-revision"
SNAPSHOT_REVISION = "a" * 64
HOOK_JOBS = {"jetstream-topology"}
HOOK_EVENTS = "pre-install,pre-upgrade"
WITHOUT_PROBES = {"hub-bot", "auction-bot", "support-bot"}
SHARED_IMAGES = {"auction-bot": "hub-bot", "support-bot": "hub-bot", "mini-app": "hub-bot"}
GRPC_PROBES = {"livenessProbe": "grpc", "readinessProbe": "grpc"}
HTTP_READINESS = {"startupProbe": "tcpSocket", "livenessProbe": "tcpSocket", "readinessProbe": "httpGet"}
MINI_APP_HTTP_PROBES = {"startupProbe": "tcpSocket", "livenessProbe": "httpGet", "readinessProbe": "httpGet"}
TCP_ONLY = {"startupProbe": "tcpSocket", "livenessProbe": "tcpSocket", "readinessProbe": "tcpSocket"}
PROBES = {"auction": HTTP_READINESS, "cloudflared": TCP_ONLY, "mini-app": MINI_APP_HTTP_PROBES}
PROBE_ACTIONS = ("grpc", "httpGet", "tcpSocket", "exec")
WORKLOAD_KINDS = {"Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Pod"}

KIND = re.compile(r'^kind:\s*"?(\w+)"?\s*$', re.M)
NAME = re.compile(r'^  name:\s*"?([\w.-]+)"?\s*$', re.M)
REPLICAS = re.compile(r"^  replicas:\s*(.+?)\s*$", re.M)
STRATEGY = re.compile(r'^  strategy:\s*\n((?:    .*\n?)*)', re.M)
IMAGE = re.compile(r'^\s*(?:- )?image:\s*"?([^"\s]+)"?\s*$', re.M)
DIGEST = re.compile(r"@sha256:[0-9a-f]{64}$")
HOOK = re.compile(r'^    helm\.sh/hook:\s*"?([\w,-]+)"?\s*$', re.M)
WEIGHT = re.compile(r'^    helm\.sh/hook-weight:\s*"?(-?\d+)"?\s*$', re.M)
REFERENCE = re.compile(r'^\s*(?:- )?(?:configMap|secretRef|configMapRef|secret):\s*\n\s+(?:name|secretName):\s*"?([\w.-]+)"?\s*$', re.M)
COMPONENT = re.compile(r'^    app\.kubernetes\.io/component:\s*"?([\w.-]+)"?\s*$', re.M)
RULES_FILE = re.compile(r'^  config\.yml:\s*(".*")\s*$', re.M)
HTTP_PORT = re.compile(r'^\s*- name:\s*"?http"?\s*\n(?:\s+(?!- )\w+:.*\n)*?\s+port:\s*(\d+)\s*$', re.M)


def documents(rendered: Path):
    for path in sorted(rendered.rglob("*.yaml")):
        for text in re.split(r"^---\s*$", path.read_text(encoding="utf-8"), flags=re.M):
            if text.strip():
                yield path.relative_to(rendered), text


def expected_replicas(name: str, enabled_keys: set[str]) -> str:
    if name not in SWITCHED:
        return "1"
    return '!!int "1"' if name in enabled_keys else '!!int "0"'


def check_workload(name: str, text: str, enabled_keys: set[str] | None = None) -> list[str]:
    enabled_keys = enabled_keys or set()
    errors = []
    replicas = REPLICAS.search(text)
    expected = expected_replicas(name, enabled_keys)
    if not replicas or replicas.group(1) != expected:
        errors.append(f"{name}: replicas must be {expected}, got {replicas.group(1) if replicas else 'none'}")

    strategy = STRATEGY.search(text)
    block = strategy.group(1) if strategy else ""
    if not re.search(r'^    type:\s*"?Recreate"?\s*$', block, re.M):
        errors.append(f"{name}: strategy must be Recreate")
    if re.search(r"^    rollingUpdate:", block, re.M):
        errors.append(f"{name}: rollingUpdate next to Recreate is rejected by the Kubernetes API")

    errors.extend(check_pod(name, text))
    if name == MINI_APP:
        errors.extend(check_mini_app(text, MINI_APP in enabled_keys))
    for checksum in ("checksum/config", "checksum/secrets"):
        if not re.search(rf'^\s+{re.escape(checksum)}:\s*"?[0-9a-f]{{64}}"?\s*$', text, re.M):
            errors.append(f"{name}: pod template has no {checksum} annotation, a values change would not roll the pod")

    if name not in WITHOUT_PROBES:
        for probe, expected in PROBES.get(name, GRPC_PROBES).items():
            action = probe_action(text, probe)
            if action is None:
                errors.append(f"{name}: no {probe}")
            elif action != expected:
                errors.append(f"{name}: {probe} must be {expected}, got {action}")
    return errors


def check_mini_app(text: str, enabled: bool) -> list[str]:
    """Mini App's own shape: separate CMD, external Secret, revision annotation."""
    errors = []
    if not re.search(r'^\s*(?:-\s+)?command:\s*\n\s+-\s+"?node"?\s*$', text, re.M):
        errors.append(f"{MINI_APP}: command must run node")
    if not re.search(r'^\s*(?:-\s+)?args:\s*\n\s+-\s+"?dist/src/mini-app/main\.js"?\s*$', text, re.M):
        errors.append(f"{MINI_APP}: args must run dist/src/mini-app/main.js")
    if not re.search(
        r'-\s+name:\s*"?rewind-snapshot"?\s*\n\s*mountPath:\s*"?' + re.escape(SNAPSHOT_MOUNT)
        + r'"?\s*\n\s*readOnly:\s*true\s*$', text, re.M
    ):
        errors.append(f"{MINI_APP}: snapshot volume must mount read-only at {SNAPSHOT_MOUNT}")
    if not re.search(
        r'-\s+name:\s*"?rewind-snapshot"?\s*\n\s*secret:\s*\n\s*secretName:\s*"?' + re.escape(SNAPSHOT_SECRET)
        + r'"?\s*$', text, re.M
    ):
        errors.append(f"{MINI_APP}: snapshot must come from the external Secret {SNAPSHOT_SECRET}")
    annotation_regex = rf'^ {{8,}}{re.escape(SNAPSHOT_REVISION_ANNOTATION)}:\s*"?([^"\n]*)"?\s*$'
    annotation = re.search(annotation_regex, text, re.M)
    if not annotation:
        errors.append(f"{MINI_APP}: pod template has no {SNAPSHOT_REVISION_ANNOTATION} annotation")
    elif enabled and annotation.group(1) != SNAPSHOT_REVISION:
        errors.append(f"{MINI_APP}: {SNAPSHOT_REVISION_ANNOTATION} must render the revision from values")
    for probe in ("livenessProbe", "readinessProbe"):
        block = probe_block(text, probe)
        if block is None:
            continue
        if not re.search(rf'^\s+path:\s*"?{re.escape(MINI_APP_HEALTH_PATH)}"?\s*$', block, re.M) or not re.search(
            rf"^\s+port:\s*{MINI_APP_PORT}\s*$", block, re.M
        ):
            errors.append(f"{MINI_APP}: {probe} must probe {MINI_APP_HEALTH_PATH} on port {MINI_APP_PORT}")
    return errors


def check_pod(name: str, text: str) -> list[str]:
    errors = []
    images = IMAGE.findall(text)
    if not images:
        errors.append(f"{name}: no image")
    for image in images:
        if not DIGEST.search(image):
            errors.append(f"{name}: image '{image}' is not pinned by @sha256 digest")

    if not re.search(r"^\s*runAsNonRoot:\s*true\s*$", text, re.M):
        errors.append(f"{name}: pod must set runAsNonRoot: true")
    if not re.search(r"^\s*limits:\s*$", text, re.M):
        errors.append(f"{name}: container has no resource limits")
    return errors


def check_hook_job(name: str, text: str) -> list[str]:
    errors = check_pod(name, text)
    hook = HOOK.search(text)
    if not hook or hook.group(1) != HOOK_EVENTS:
        errors.append(f"{name}: Job must be a {HOOK_EVENTS} hook, got {hook.group(1) if hook else 'no hook'}")
    if not re.search(r'^\s*restartPolicy:\s*"?Never"?\s*$', text, re.M):
        errors.append(f"{name}: Job pod must set restartPolicy: Never")
    return errors


def probe_block(text: str, probe: str) -> str | None:
    block = re.search(rf"^([ -]*){probe}:\s*\n((?:\1\s+\S.*\n?)*)", text, re.M)
    return block.group(2) if block else None


def probe_action(text: str, probe: str) -> str | None:
    """The handler of a probe: the first action key among the lines nested under it."""
    block = probe_block(text, probe)
    if block is None:
        return None
    actions = re.findall(rf"^\s*({'|'.join(PROBE_ACTIONS)}):", block, re.M)
    return actions[0] if actions else "none"


def hook_weight(text: str) -> int:
    """Helm reads a missing weight as 0."""
    weight = WEIGHT.search(text)
    return int(weight.group(1)) if weight else 0


def check_tunnel(
    text: str,
    rules: str | None,
    origin: str | None,
    mini_app_origin: str | None,
    app_enabled: bool,
    tunnel_enabled: bool = True,
) -> list[str]:
    errors = []
    if not re.search(r'^\s+checksum/ingress:\s*"?[0-9a-f]{64}"?\s*$', text, re.M):
        errors.append(f"{TUNNEL}: pod template has no checksum/ingress annotation, a rules change would not roll the pod")
    if TUNNEL_RULES not in REFERENCE.findall(text):
        errors.append(f"{TUNNEL}: pod does not mount the {TUNNEL_RULES} ConfigMap")
    if "--token" in text or "TUNNEL_TOKEN" in text:
        errors.append(f"{TUNNEL}: the token must come from TUNNEL_TOKEN in the Secret through envFrom, not the pod spec")
    if rules is None:
        errors.append(f"{TUNNEL}: chart renders no {TUNNEL_RULES} ConfigMap with config.yml")
    elif origin is None:
        errors.append(f"{TUNNEL}: chart renders no {TUNNEL_ORIGIN} Service with an http port for the rules to reach")
    elif mini_app_origin is None:
        errors.append(f"{TUNNEL}: chart renders no {MINI_APP_ORIGIN} Service with an http port for the rules to reach")
    elif not tunnel_enabled:
        expected = "ingress:\n  - service: http_status:404\n"
        if rules != expected:
            errors.append(
                f"{TUNNEL}: ingress rules while cloudflared is disabled must be only http_status:404, got {rules!r}"
            )
    else:
        expected = (
            "ingress:\n"
            f"  - hostname: {SCREEN_HOSTNAME}\n"
            f"    path: {SCREEN_PATH}\n"
            f"    service: http://{origin}\n"
        )
        if app_enabled:
            expected += (
                f"  - hostname: {APP_HOSTNAME}\n"
                f"    path: {APP_PATH}\n"
                f"    service: http://{mini_app_origin}\n"
            )
        expected += "  - service: http_status:404\n"
        if rules != expected:
            errors.append(
                f"{TUNNEL}: ingress rules must be exact host+path pairs "
                f"({SCREEN_HOSTNAME} + {SCREEN_PATH} -> {origin}"
                + (f", {APP_HOSTNAME} + {APP_PATH} -> {mini_app_origin}" if app_enabled else "")
                + f") and 404 the rest, got {rules!r}"
            )
    return errors


def check_rendered(rendered: Path, enabled_keys: set[str] | None = None) -> list[str]:
    enabled_keys = enabled_keys or set()
    errors = []
    found = {}
    images = {}
    inputs = {}
    jobs = {}
    workloads = {}
    rules = None
    origins = {}
    mini_app_config = None
    for path, text in documents(rendered):
        kind = KIND.search(text)
        component = COMPONENT.search(text)
        object_name = NAME.search(text)
        if (
            kind
            and kind.group(1) == "Secret"
            and object_name
            and object_name.group(1) == SNAPSHOT_SECRET
        ):
            errors.append(f"{MINI_APP}: snapshot Secret {SNAPSHOT_SECRET} must live outside the Helm chart")
        if (
            kind
            and kind.group(1) == "ConfigMap"
            and component
            and component.group(1) == MINI_APP
        ):
            mini_app_config = text
        if kind and kind.group(1) == "ConfigMap" and object_name and object_name.group(1) == TUNNEL_RULES:
            data = RULES_FILE.search(text)
            rules = json.loads(data.group(1)) if data else None
            continue
        if kind and kind.group(1) == "Service" and object_name and object_name.group(1) in (TUNNEL_ORIGIN, MINI_APP_ORIGIN):
            port = HTTP_PORT.search(text)
            if port:
                origins[object_name.group(1)] = f"{object_name.group(1)}:{port.group(1)}"
            continue
        if component and component.group(1) in HOOK_JOBS and (not kind or kind.group(1) not in WORKLOAD_KINDS):
            hook = HOOK.search(text)
            if not hook or hook.group(1) != HOOK_EVENTS:
                errors.append(
                    f"{component.group(1)}: {kind.group(1) if kind else 'object'} in {path} must be a {HOOK_EVENTS} hook "
                    f"like its Job, got {hook.group(1) if hook else 'no hook'}")
            input_name = NAME.search(text)
            if input_name:
                inputs[input_name.group(1)] = (component.group(1), kind.group(1) if kind else "object", path, hook_weight(text))
            continue
        if not kind or kind.group(1) not in WORKLOAD_KINDS:
            continue
        name_match = NAME.search(text)
        raw = name_match.group(1) if name_match else f"<unnamed in {path}>"
        name = raw.removesuffix("-deployment")
        if name in HOOK_JOBS:
            if kind.group(1) != "Job":
                errors.append(f"{name}: workload kind {kind.group(1)}, expected a hook Job")
            if name in found:
                errors.append(f"{name}: rendered twice ({found[name]} and {path})")
            found[name] = path
            jobs[name] = (hook_weight(text), REFERENCE.findall(text))
            errors.extend(check_hook_job(name, text))
            continue
        if kind.group(1) != "Deployment":
            errors.append(f"{name}: workload kind {kind.group(1)}, expected Deployment")
        if name in found:
            errors.append(f"{name}: rendered twice ({found[name]} and {path})")
        found[name] = path
        images[name] = IMAGE.findall(text)
        workloads[name] = text
        if name in WORKLOADS:
            errors.extend(check_workload(name, text, enabled_keys))

    if TUNNEL in workloads:
        errors.extend(check_tunnel(
            workloads[TUNNEL],
            rules,
            origins.get(TUNNEL_ORIGIN),
            origins.get(MINI_APP_ORIGIN),
            app_enabled=MINI_APP in enabled_keys,
            tunnel_enabled=TUNNEL in enabled_keys,
        ))
    if MINI_APP in workloads:
        if mini_app_config is None or not re.search(
            r'REWIND_SNAPSHOT_PATH:\s*"?' + re.escape(SNAPSHOT_PATH) + r'"?\s*$', mini_app_config, re.M
        ):
            errors.append(f"{MINI_APP}: config must set REWIND_SNAPSHOT_PATH to {SNAPSHOT_PATH}")
        if MINI_APP_ORIGIN not in origins:
            errors.append(f"{MINI_APP}: chart renders no {MINI_APP_ORIGIN} Service with an http port")

    for name in sorted(set(found) - WORKLOADS - HOOK_JOBS):
        errors.append(f"{name}: workload is not one of the chart services {sorted(WORKLOADS)}")
    for name in sorted(WORKLOADS - set(found)):
        errors.append(f"{name}: chart service has no workload")
    for name in sorted(HOOK_JOBS - set(found)):
        errors.append(f"{name}: chart has no hook Job")
    for name, owner in sorted(SHARED_IMAGES.items()):
        if name in images and owner in images and images[name] != images[owner]:
            errors.append(f"{name}: image {images[name]} differs from {owner}'s {images[owner]}, the two must run one image")
    for name, (weight, references) in sorted(jobs.items()):
        # A reference to an object the chart does not render passes helm and
        # leaves the pod in ContainerCreating until the Job's deadline.
        for reference in references:
            if reference not in inputs or inputs[reference][0] != name:
                errors.append(f"{name}: Job reads {reference}, which the chart does not render as its hook input")
    for input_name, (name, kind, path, weight) in sorted(inputs.items()):
        if name in jobs and weight >= jobs[name][0]:
            errors.append(
                f"{name}: {kind} {input_name} in {path} has hook weight {weight}, not below its Job's {jobs[name][0]}: "
                f"the order would rest on Helm's kind order alone")
    return errors


def check_chart_sources(chart: Path) -> list[str]:
    """Checks that the checksum and revision annotations are computed by Helm."""
    errors = []
    deployment = chart / "templates" / "cloudflared" / "deployment.yaml"
    if not deployment.is_file():
        errors.append(f"{TUNNEL}: chart has no templates/cloudflared/deployment.yaml")
    else:
        text = deployment.read_text(encoding="utf-8")
        expected = "include (print $.Template.BasePath `/cloudflared/ingress.yaml`) . | sha256sum"
        annotation = re.search(
            r'^\s+checksum/ingress:\s*"?\{\{\s*([^}]+)\}\}"?\s*$', text, re.M
        )
        if not annotation or expected not in annotation.group(1):
            errors.append(
                f"{TUNNEL}: checksum/ingress must be sha256sum of the rendered ingress ConfigMap, not a static value"
            )
    mini_app = chart / "templates" / "mini-app" / "deployment.yaml"
    if not mini_app.is_file():
        errors.append(f"{MINI_APP}: chart has no templates/mini-app/deployment.yaml")
    else:
        text = mini_app.read_text(encoding="utf-8")
        annotation = re.search(
            rf'^\s+{re.escape(SNAPSHOT_REVISION_ANNOTATION)}:\s*(.+)$',
            text,
            re.M,
        )
        if (
            not annotation
            or "{{" not in annotation.group(1)
            or ".Values.config.mini_app.rewind_snapshot_revision" not in annotation.group(1)
        ):
            errors.append(
                f"{MINI_APP}: {SNAPSHOT_REVISION_ANNOTATION} must render config.mini_app.rewind_snapshot_revision"
            )
    return errors


def check_values(values: Path) -> list[str]:
    """Every leaf under the top-level `secrets:` key must be an empty string."""
    errors = []
    inside = False
    path: list[str] = []
    for line in values.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        if indent == 0:
            inside = line.rstrip() == "secrets:"
            path = []
            continue
        if not inside:
            continue
        key, _, value = line.strip().partition(":")
        depth = indent // 2 - 1
        path = path[:depth] + [key]
        value = value.strip()
        if value and value not in ('""', "''"):
            errors.append(f"secret '{'.'.join(path)}' has a value in the chart's values.yaml")
    return errors


def render(chart: Path, values: Path, out: Path, extra: list[str]) -> None:
    subprocess.run(["helm", "lint", str(chart), "--strict", "-f", str(values), *extra], check=True)
    subprocess.run(
        ["helm", "template", "solguficky-hub", str(chart), "-f", str(values), *extra, "--output-dir", str(out)],
        check=True,
        stdout=subprocess.DEVNULL,
    )


def switched_on(workloads: list[str] | None = None) -> list[str]:
    selected = list(SWITCHED) if workloads is None else workloads
    return [arg for workload in selected for arg in ("--set", f"enabled.{SWITCHED[workload]}=true")]


ALL_SWITCHED = set(SWITCHED)
WITHOUT_APP = set(SWITCHED) - {MINI_APP}


def helm_template_must_fail(chart: Path, values: Path, extra: list[str], label: str) -> str | None:
    try:
        subprocess.run(
            ["helm", "template", "solguficky-hub", str(chart), "-f", str(values), *extra],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except subprocess.CalledProcessError:
        return None
    return f"chart must reject {label}: helm template succeeded"


def check_helm_rejections(chart: Path, values: Path) -> list[str]:
    errors = []
    for revision, label in [
        ("", "enabled Mini App with empty rewind_snapshot_revision"),
        ("not-a-sha", "enabled Mini App with invalid rewind_snapshot_revision"),
    ]:
        failure = helm_template_must_fail(
            chart,
            values,
            [
                "--set",
                "enabled.mini_app=true",
                "--set",
                f"config.mini_app.rewind_snapshot_revision={revision}",
            ],
            label,
        )
        if failure is not None:
            errors.append(failure)
    return errors


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[0] == "--rendered":
        errors = check_rendered(Path(argv[1]))
    elif len(argv) == 2 and argv[0] == "--rendered-enabled":
        errors = check_rendered(Path(argv[1]), ALL_SWITCHED)
    elif len(argv) == 2 and argv[0] == "--rendered-without-app":
        errors = check_rendered(Path(argv[1]), WITHOUT_APP)
    elif len(argv) == 2 and argv[0] == "--values":
        errors = check_values(Path(argv[1]))
    elif len(argv) == 2:
        # Four states: all switches off with empty hostnames/revision, all on,
        # cloudflared on with Mini App off so the screen route and its SSE stay
        # intact; plus negative Helm renders of an enabled Mini App without a
        # valid snapshot revision.
        empty_off = [
            "--set",
            "config.cloudflared.screen_hostname=",
            "--set",
            "config.cloudflared.app_hostname=",
            "--set",
            "config.mini_app.rewind_snapshot_revision=",
        ]
        with tempfile.TemporaryDirectory() as off, tempfile.TemporaryDirectory() as on, tempfile.TemporaryDirectory() as without_app:
            try:
                render(Path(argv[0]), Path(argv[1]), Path(off), empty_off)
                render(Path(argv[0]), Path(argv[1]), Path(on), switched_on())
                render(Path(argv[0]), Path(argv[1]), Path(without_app), switched_on(sorted(WITHOUT_APP)))
            except subprocess.CalledProcessError as error:
                print(f"check-chart: {' '.join(error.cmd[:2])} failed with exit code {error.returncode}", file=sys.stderr)
                return 1
            errors = (
                check_values(Path(argv[0]) / "values.yaml")
                + check_chart_sources(Path(argv[0]))
                + check_rendered(Path(off))
                + check_rendered(Path(on), ALL_SWITCHED)
                + check_rendered(Path(without_app), WITHOUT_APP)
                + check_helm_rejections(Path(argv[0]), Path(argv[1]))
            )
    else:
        print(__doc__, file=sys.stderr)
        return 2

    for error in errors:
        print(f"check-chart: {error}", file=sys.stderr)
    if errors:
        return 1
    checked = "chart values have no secret values" if argv[0] == "--values" else \
        f"{len(WORKLOADS)} workloads and {len(HOOK_JOBS)} hook Job match the production chart rules"
    print(f"check-chart: {checked}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
