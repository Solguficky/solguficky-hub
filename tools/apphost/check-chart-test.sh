#!/usr/bin/env sh
# Fixture cases for tools/apphost/check-chart.py.
#
# The chart CI renders is one happy path and cannot show that the check fails
# where it must. So each case gets its own rendered tree: ten Deployments in
# the shape the generator emits, with one defect, and the failure must name the
# workload and the rule it breaks. Runs without helm: it feeds rendered trees.

set -eu

root=$(git rev-parse --show-toplevel)
check="$root/tools/apphost/check-chart.py"
python=${PYTHON:-python3}
failed=0
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

digest=sha256:0000000000000000000000000000000000000000000000000000000000000000
checksum=1111111111111111111111111111111111111111111111111111111111111111
revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

# probes NAME - probes of the service's form: gRPC, or HTTP readiness with TCP
# startup and liveness for Auction
probes() {
    if [ "$1" = auction ]; then
        cat <<EOF
          livenessProbe:
            tcpSocket:
              port: 8080
          name: "$1"
          readinessProbe:
            httpGet:
              path: "/health"
              port: 8080
          startupProbe:
            tcpSocket:
              port: 8080
EOF
    else
        cat <<EOF
          livenessProbe:
            grpc:
              port: 8080
          name: "$1"
          readinessProbe:
            grpc:
              service: "$1.v1.Service"
              port: 8080
EOF
    fi
}

# image NAME - the image a service runs: the auction, support and Mini App
# workloads run the hub bot's image
image() {
    case "$1" in
        auction-bot | support-bot | mini-app) echo "ghcr.io/solguficky/hub-bot@$digest" ;;
        *) echo "ghcr.io/solguficky/$1@$digest" ;;
    esac
}

# deployment NAME - a Deployment that satisfies every rule; cases edit it with sed
deployment() {
    cat <<EOF
---
apiVersion: "apps/v1"
kind: "Deployment"
metadata:
  name: "$1-deployment"
spec:
  template:
    metadata:
      annotations:
        checksum/config: "$checksum"
        checksum/secrets: "$checksum"
    spec:
      containers:
        - image: "$(image "$1")"
EOF
    probes "$1"
    cat <<EOF
          resources:
            limits:
              cpu: "1"
              memory: "256Mi"
      securityContext:
        runAsNonRoot: true
  replicas: 1
  strategy:
    type: "Recreate"
EOF
}

# mini_app_deployment - Mini App's switched workload: own node command, HTTP
# probes, read-only snapshot from the external Secret and revision annotation
mini_app_deployment() {
    cat <<EOF
---
apiVersion: "apps/v1"
kind: "Deployment"
metadata:
  name: "mini-app-deployment"
spec:
  template:
    metadata:
      annotations:
        checksum/config: "$checksum"
        checksum/secrets: "$checksum"
        rewind.solguficky/snapshot-revision: ""
    spec:
      containers:
        - command:
            - "node"
          image: "ghcr.io/solguficky/hub-bot@$digest"
          livenessProbe:
            httpGet:
              path: "/health"
              port: 8080
          name: "mini-app"
          readinessProbe:
            httpGet:
              path: "/health"
              port: 8080
          startupProbe:
            tcpSocket:
              port: 8080
          args:
            - "dist/src/mini-app/main.js"
          resources:
            limits:
              cpu: "1"
              memory: "256Mi"
          volumeMounts:
            - name: "rewind-snapshot"
              mountPath: "/etc/mini-app/rewind"
              readOnly: true
      volumes:
        - name: "rewind-snapshot"
          secret:
            secretName: "mini-app-rewind-snapshot"
      securityContext:
        runAsNonRoot: true
  replicas: !!int "0"
  strategy:
    type: "Recreate"
EOF
}

mini_app_config() {
    cat <<EOF
---
apiVersion: "v1"
kind: "ConfigMap"
metadata:
  name: "mini-app-config"
  labels:
    app.kubernetes.io/component: "mini-app"
data:
  IDENTITY_GRPC_URL: "http://identity-service:50051"
  REWIND_SNAPSHOT_PATH: "/etc/mini-app/rewind/snapshot.json"
  REWIND_SNAPSHOT_REVISION: ""
EOF
}

mini_app_service() {
    cat <<EOF
---
apiVersion: "v1"
kind: "Service"
metadata:
  name: "mini-app-service"
spec:
  type: "ClusterIP"
  ports:
    - name: "http"
      protocol: "TCP"
      port: 8080
      targetPort: 8080
EOF
}

# topology - the JetStream topology hook Job and the ConfigMap it reads, both
# pre-hooks in the shape the AppHost publish emits
topology() {
    cat <<EOF
---
apiVersion: "batch/v1"
kind: "Job"
metadata:
  name: "jetstream-topology"
  annotations:
    helm.sh/hook: "pre-install,pre-upgrade"
    helm.sh/hook-weight: "0"
  labels:
    app.kubernetes.io/component: "jetstream-topology"
spec:
  template:
    spec:
      containers:
        - image: "docker.io/natsio/nats-box@$digest"
          resources:
            limits:
              memory: "64Mi"
      securityContext:
        runAsNonRoot: true
      restartPolicy: "Never"
      volumes:
        - name: "topology"
          configMap:
            name: "jetstream-topology-files"
---
apiVersion: "v1"
kind: "ConfigMap"
metadata:
  name: "jetstream-topology-files"
  annotations:
    helm.sh/hook: "pre-install,pre-upgrade"
    helm.sh/hook-weight: "-10"
  labels:
    app.kubernetes.io/component: "jetstream-topology"
EOF
}

# tunnel - the public entry tunnel switched off, its ingress rules and the
# Auction Service they reach, in the shape the AppHost publish emits (ADR-071)
tunnel() {
    cat <<EOF
---
apiVersion: "apps/v1"
kind: "Deployment"
metadata:
  name: "cloudflared-deployment"
spec:
  selector:
    matchLabels:
      app.kubernetes.io/component: "cloudflared"
  revisionHistoryLimit: 3
  strategy:
    type: "Recreate"
  template:
    metadata:
      annotations:
        checksum/config: "$checksum"
        checksum/secrets: "$checksum"
        checksum/ingress: "$checksum"
    spec:
      containers:
        - image: "docker.io/cloudflare/cloudflared@$digest"
          livenessProbe:
            tcpSocket:
              port: 2000
          name: "cloudflared"
          readinessProbe:
            tcpSocket:
              port: 2000
          startupProbe:
            tcpSocket:
              port: 2000
          args:
            - "tunnel"
            - "--config"
            - "/etc/cloudflared/config.yml"
            - "run"
          resources:
            limits:
              cpu: "200m"
              memory: "128Mi"
      volumes:
        - name: "ingress"
          configMap:
            name: "cloudflared-ingress"
      securityContext:
        runAsNonRoot: true
  replicas: !!int "0"
EOF
    cat <<'EOF'
---
apiVersion: "v1"
kind: "ConfigMap"
metadata:
  name: "cloudflared-ingress"
  labels:
    app.kubernetes.io/component: "cloudflared"
data:
  config.yml: "ingress:\n  - service: http_status:404\n"
EOF
}

# auction_service - the Service the tunnel's rules reach
auction_service() {
    cat <<EOF
---
apiVersion: "v1"
kind: "Service"
metadata:
  name: "auction-service"
spec:
  type: "ClusterIP"
  ports:
    - name: "http"
      protocol: "TCP"
      port: 8080
      targetPort: 8080
    - name: "grpc"
      protocol: "TCP"
      port: 8081
      targetPort: 8081
EOF
}

# tree CASE - a rendered tree with the ten chart workloads and the topology
# Job; Achievements, Mini App and the tunnel are switched off
tree() {
    work="$scratch/$1"
    for name in identity meetups notifications hub-bot auction auction-bot support-bot achievements; do
        mkdir -p "$work/solguficky-hub/templates/$name"
        deployment "$name" > "$work/solguficky-hub/templates/$name/deployment.yaml"
    done
    sed -i 's/  replicas: 1/  replicas: !!int "0"/' "$work/solguficky-hub/templates/achievements/deployment.yaml"
    mkdir -p "$work/solguficky-hub/templates/mini-app"
    mini_app_deployment > "$work/solguficky-hub/templates/mini-app/deployment.yaml"
    mini_app_config > "$work/solguficky-hub/templates/mini-app/config.yaml"
    mini_app_service > "$work/solguficky-hub/templates/mini-app/service.yaml"
    auction_service > "$work/solguficky-hub/templates/auction/service.yaml"
    mkdir -p "$work/solguficky-hub/templates/cloudflared"
    tunnel > "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
    mkdir -p "$work/solguficky-hub/templates/jetstream-topology"
    topology > "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
    echo "$work"
}

# enable_switched WORK - cloudflared and achievements run one replica
enable_switched() {
    sed -i 's/replicas: !!int "0"/replicas: !!int "1"/' "$1/solguficky-hub/templates/cloudflared/deployment.yaml" \
        "$1/solguficky-hub/templates/achievements/deployment.yaml"
}

# enable_mini_app WORK - Mini App runs one replica with a valid revision
enable_mini_app() {
    sed -i 's/replicas: !!int "0"/replicas: !!int "1"/' "$1/solguficky-hub/templates/mini-app/deployment.yaml"
    sed -i "s|rewind.solguficky/snapshot-revision: \"\"|rewind.solguficky/snapshot-revision: \"$revision\"|" \
        "$1/solguficky-hub/templates/mini-app/deployment.yaml"
    sed -i "s|REWIND_SNAPSHOT_REVISION: \"\"|REWIND_SNAPSHOT_REVISION: \"$revision\"|" \
        "$1/solguficky-hub/templates/mini-app/config.yaml"
}

# add_screen_rule WORK / add_app_rule WORK - exact host+path rules before 404
add_screen_rule() {
    sed -i 's|  - service: http_status:404\\n|  - hostname: screen.example.org\\n    path: ^/screen/\\n    service: http://auction-service:8080\\n  - service: http_status:404\\n|' \
        "$1/solguficky-hub/templates/cloudflared/deployment.yaml"
}

add_app_rule() {
    sed -i 's|  - service: http_status:404\\n|  - hostname: app.example.org\\n    path: ^/app/\\n    service: http://mini-app-service:8080\\n  - service: http_status:404\\n|' \
        "$1/solguficky-hub/templates/cloudflared/deployment.yaml"
}

# A case renders with the tunnel switched off unless it names --rendered-enabled.
assert_passes() {
    if output=$("$python" "$check" "${3:---rendered}" "$2" 2>&1); then
        echo "ok   $1"
    else
        echo "FAIL $1: expected success, got:"
        echo "$output" | sed 's/^/     /'
        failed=1
    fi
}

assert_fails() {
    if output=$("$python" "$check" "${4:---rendered}" "$3" 2>&1); then
        echo "FAIL $1: expected failure, got success"
        failed=1
    elif echo "$output" | grep -qF -- "$2"; then
        echo "ok   $1"
    else
        echo "FAIL $1: failure does not name '$2':"
        echo "$output" | sed 's/^/     /'
        failed=1
    fi
}

work=$(tree good)
assert_passes "ten workloads and the topology Job by the rules pass" "$work"

work=$(tree tunnel-enabled)
enable_switched "$work"
enable_mini_app "$work"
add_screen_rule "$work"
add_app_rule "$work"
assert_passes "the switched workloads run one replica where the environment enables them" "$work" --rendered-enabled

work=$(tree tunnel-without-app)
enable_switched "$work"
add_screen_rule "$work"
assert_passes "cloudflared on without Mini App keeps the screen route and its 404" "$work" --rendered-without-app

work=$(tree achievements-on-without-key)
sed -i 's/replicas: !!int "0"/replicas: !!int "1"/' "$work/solguficky-hub/templates/achievements/deployment.yaml"
assert_fails "Achievements running in an environment that did not enable it" 'achievements: replicas must be !!int "0", got !!int "1"' "$work"

work=$(tree achievements-plain-count)
sed -i 's/replicas: !!int "0"/replicas: 1/' "$work/solguficky-hub/templates/achievements/deployment.yaml"
assert_fails "Achievements running without a switch" 'achievements: replicas must be !!int "0", got 1' "$work"

work=$(tree tunnel-on-without-key)
sed -i 's/replicas: !!int "0"/replicas: !!int "1"/' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "the tunnel running in an environment that did not enable it" 'cloudflared: replicas must be !!int "0", got !!int "1"' "$work"

work=$(tree tunnel-off-with-key)
assert_fails "the tunnel staying off where the environment enables it" 'cloudflared: replicas must be !!int "1", got !!int "0"' "$work" --rendered-enabled

work=$(tree tunnel-quoted-count)
sed -i 's/replicas: !!int "0"/replicas: "1"/' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a quoted replica count the Kubernetes API rejects" 'cloudflared: replicas must be !!int "1", got "1"' "$work" --rendered-enabled

work=$(tree tunnel-unanchored-path)
enable_switched "$work"
add_screen_rule "$work"
sed -i 's|path: \^/screen/|path: /screen/|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "an unanchored screen path that passes /x/screen/y" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-without-app

work=$(tree tunnel-no-catch-all)
enable_switched "$work"
add_screen_rule "$work"
sed -i 's|  - service: http_status:404\\n||' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "rules without the 404 catch-all" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-without-app

work=$(tree tunnel-to-grpc)
enable_switched "$work"
add_screen_rule "$work"
sed -i 's|auction-service:8080|auction-service:8081|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "rules reaching the gRPC port" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-without-app

work=$(tree tunnel-origin-missing)
rm "$work/solguficky-hub/templates/auction/service.yaml"
assert_fails "rules reaching a Service the chart does not render" "cloudflared: chart renders no auction-service Service" "$work"

work=$(tree tunnel-mini-app-origin-missing)
rm "$work/solguficky-hub/templates/mini-app/service.yaml"
assert_fails "rules reaching a Mini App Service the chart does not render" "cloudflared: chart renders no mini-app-service Service" "$work"

work=$(tree tunnel-cross-pair)
enable_switched "$work"
add_screen_rule "$work"
sed -i 's|path: \^/screen/|path: ^/app/|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a cross-pair path on the screen hostname" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-without-app

work=$(tree tunnel-app-route-without-switch)
add_app_rule "$work"
assert_fails "the app route rendered while cloudflared is off" "cloudflared: ingress rules while cloudflared is disabled must be only http_status:404" "$work"

work=$(tree tunnel-app-route-missing-when-enabled)
enable_switched "$work"
enable_mini_app "$work"
add_screen_rule "$work"
assert_fails "Mini App enabled but its route missing" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-enabled

work=$(tree tunnel-same-hostnames)
enable_switched "$work"
enable_mini_app "$work"
add_screen_rule "$work"
add_app_rule "$work"
sed -i 's|  - hostname: app.example.org|  - hostname: screen.example.org|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "both routes on the same hostname" "cloudflared: ingress rules must be exact host+path pairs" "$work" --rendered-enabled

work=$(tree tunnel-token-argument)
sed -i 's|            - "run"|            - "run"\n            - "--token"|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "the token in the pod spec" "cloudflared: the token must come from TUNNEL_TOKEN" "$work"

work=$(tree tunnel-token-inline)
sed -i 's|          args:|          env:\n            - name: "TUNNEL_TOKEN"\n              value: "leaked"\n          args:|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "the token inline in the pod env" "cloudflared: the token must come from TUNNEL_TOKEN" "$work"

work=$(tree tunnel-readiness-on-cloudflare)
sed -i '/readinessProbe:/{n;s/tcpSocket:/httpGet:/}' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a tunnel readiness that waits for Cloudflare" "cloudflared: readinessProbe must be tcpSocket, got httpGet" "$work"

work=$(tree tunnel-no-ingress-checksum)
sed -i '/checksum\/ingress:/d' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a pod that a rules change would not roll" "cloudflared: pod template has no checksum/ingress annotation" "$work"

work=$(tree tunnel-bad-ingress-checksum)
sed -i 's|checksum/ingress: "[0-9a-f]*"|checksum/ingress: "rules"|' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a static rules checksum instead of the rendered one" "cloudflared: pod template has no checksum/ingress annotation" "$work"

work=$(tree tunnel-rules-unmounted)
sed -i 's/^            name: "cloudflared-ingress"$/            name: "cloudflared-other"/' "$work/solguficky-hub/templates/cloudflared/deployment.yaml"
assert_fails "a tunnel that does not mount its rules" "cloudflared: pod does not mount the cloudflared-ingress ConfigMap" "$work"

work=$(tree bot-without-probes)
sed -i '/Probe:/,/port:/d' "$work/solguficky-hub/templates/hub-bot/deployment.yaml"
sed -i '/Probe:/,/port:/d' "$work/solguficky-hub/templates/auction-bot/deployment.yaml"
sed -i '/Probe:/,/port:/d' "$work/solguficky-hub/templates/support-bot/deployment.yaml"
assert_passes "the three bots are the workloads allowed without probes" "$work"

work=$(tree two-replicas)
sed -i 's/replicas: 1/replicas: 2/' "$work/solguficky-hub/templates/meetups/deployment.yaml"
assert_fails "a second replica" "meetups: replicas must be 1, got 2" "$work"

work=$(tree rolling-update)
sed -i 's/type: "Recreate"/type: "RollingUpdate"/' "$work/solguficky-hub/templates/identity/deployment.yaml"
assert_fails "a rolling update" "identity: strategy must be Recreate" "$work"

work=$(tree rolling-update-block)
sed -i 's/  strategy:/  strategy:\n    rollingUpdate:\n      maxSurge: 0/' "$work/solguficky-hub/templates/notifications/deployment.yaml"
assert_fails "a rollingUpdate block next to Recreate" "notifications: rollingUpdate next to Recreate" "$work"

work=$(tree image-tag)
sed -i "s|hub-bot@$digest|hub-bot:latest|" "$work/solguficky-hub/templates/hub-bot/deployment.yaml"
sed -i "s|hub-bot@$digest|hub-bot:latest|" "$work/solguficky-hub/templates/auction-bot/deployment.yaml"
sed -i "s|hub-bot@$digest|hub-bot:latest|" "$work/solguficky-hub/templates/support-bot/deployment.yaml"
assert_fails "an image by tag" "hub-bot: image 'ghcr.io/solguficky/hub-bot:latest' is not pinned" "$work"

work=$(tree auction-bot-own-image)
sed -i "s|hub-bot@$digest|auction-bot@$digest|" "$work/solguficky-hub/templates/auction-bot/deployment.yaml"
assert_fails "the auction bot on an image of its own" "auction-bot: image ['ghcr.io/solguficky/auction-bot@$digest'] differs from hub-bot's" "$work"

work=$(tree support-bot-own-image)
sed -i "s|hub-bot@$digest|support-bot@$digest|" "$work/solguficky-hub/templates/support-bot/deployment.yaml"
assert_fails "the support bot on an image of its own" "support-bot: image ['ghcr.io/solguficky/support-bot@$digest'] differs from hub-bot's" "$work"

work=$(tree mini-app-own-image)
sed -i "s|hub-bot@$digest|mini-app@$digest|" "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App on an image of its own" "mini-app: image ['ghcr.io/solguficky/mini-app@$digest'] differs from hub-bot's" "$work"

work=$(tree mini-app-command-missing)
sed -i '/command:/,/node/d' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App without its own node command" "mini-app: command must run node" "$work"

work=$(tree mini-app-args-wrong)
sed -i 's|dist/src/mini-app/main.js|dist/src/main.js|' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App falling back to the long-polling bot entry" "mini-app: args must run dist/src/mini-app/main.js" "$work"

work=$(tree mini-app-snapshot-annotation-missing)
sed -i '/rewind.solguficky\/snapshot-revision:/d' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App without a snapshot revision annotation" "mini-app: pod template has no rewind.solguficky/snapshot-revision annotation" "$work"

work=$(tree mini-app-snapshot-annotation-wrong)
enable_switched "$work"
enable_mini_app "$work"
add_screen_rule "$work"
add_app_rule "$work"
sed -i "s|$revision|0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef|" "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App with a hardcoded snapshot revision" "mini-app: rewind.solguficky/snapshot-revision must render the revision from values" "$work" --rendered-enabled

work=$(tree mini-app-liveness-tcp)
sed -i '0,/httpGet:/s//tcpSocket:/' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App liveness over TCP" "mini-app: livenessProbe must be httpGet, got tcpSocket" "$work"

work=$(tree mini-app-probe-path-wrong)
sed -i '0,/path: "\/health"/s//path: "\/ready"/' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App liveness probing another path" "mini-app: livenessProbe must probe /health on port 8080" "$work"

work=$(tree mini-app-snapshot-writable)
sed -i '/mountPath: "\/etc\/mini-app\/rewind"/{n;s/readOnly: true/readOnly: false/}' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App with a writable snapshot mount" "mini-app: snapshot volume must mount read-only at /etc/mini-app/rewind" "$work"

work=$(tree mini-app-snapshot-secret-missing)
sed -i 's/secretName: "mini-app-rewind-snapshot"/secretName: "other-secret"/' "$work/solguficky-hub/templates/mini-app/deployment.yaml"
assert_fails "Mini App snapshot from another Secret" "mini-app: snapshot must come from the external Secret mini-app-rewind-snapshot" "$work"

work=$(tree mini-app-snapshot-secret-in-chart)
mkdir -p "$work/solguficky-hub/templates/mini-app-secret"
printf '%s\n' 'apiVersion: "v1"' 'kind: "Secret"' 'metadata:' '  name: "mini-app-rewind-snapshot"' > "$work/solguficky-hub/templates/mini-app-secret/secret.yaml"
assert_fails "snapshot Secret rendered inside the chart" "mini-app: snapshot Secret mini-app-rewind-snapshot must live outside the Helm chart" "$work"

work=$(tree mini-app-config-path-wrong)
sed -i 's|/etc/mini-app/rewind/snapshot.json|/tmp/snapshot.json|' "$work/solguficky-hub/templates/mini-app/config.yaml"
assert_fails "Mini App reading the snapshot from an unexpected path" "mini-app: config must set REWIND_SNAPSHOT_PATH to /etc/mini-app/rewind/snapshot.json" "$work"

work=$(tree mini-app-missing)
rm -r "$work/solguficky-hub/templates/mini-app"
assert_fails "Mini App missing from the chart" "mini-app: chart service has no workload" "$work"

work=$(tree root)
sed -i '/runAsNonRoot/d' "$work/solguficky-hub/templates/identity/deployment.yaml"
assert_fails "a pod that may run as root" "identity: pod must set runAsNonRoot" "$work"

work=$(tree no-limits)
sed -i '/limits:/,/memory:/d' "$work/solguficky-hub/templates/meetups/deployment.yaml"
assert_fails "a container without limits" "meetups: container has no resource limits" "$work"

work=$(tree no-config-checksum)
sed -i '/checksum\/config:/d' "$work/solguficky-hub/templates/notifications/deployment.yaml"
assert_fails "a pod that a values change would not roll" "notifications: pod template has no checksum/config annotation" "$work"

work=$(tree no-readiness)
sed -i '/readinessProbe:/,/port:/d' "$work/solguficky-hub/templates/notifications/deployment.yaml"
assert_fails "a gRPC service without readiness" "notifications: no readinessProbe" "$work"

work=$(tree auction-without-liveness)
sed -i '/livenessProbe:/,/port:/d' "$work/solguficky-hub/templates/auction/deployment.yaml"
assert_fails "Auction without liveness" "auction: no livenessProbe" "$work"

work=$(tree auction-missing)
rm -r "$work/solguficky-hub/templates/auction"
assert_fails "Auction missing from the chart" "auction: chart service has no workload" "$work"

work=$(tree auction-liveness-on-readiness)
sed -i '/livenessProbe:/{n;s/tcpSocket:/httpGet:/}' "$work/solguficky-hub/templates/auction/deployment.yaml"
assert_fails "Auction liveness on the readiness path" "auction: livenessProbe must be tcpSocket, got httpGet" "$work"

work=$(tree grpc-probe-swapped)
sed -i '/readinessProbe:/{n;s/grpc:/httpGet:/}' "$work/solguficky-hub/templates/meetups/deployment.yaml"
assert_fails "a gRPC service with an HTTP readiness" "meetups: readinessProbe must be grpc, got httpGet" "$work"

work=$(tree leaked-build-step)
mkdir -p "$work/solguficky-hub/templates/identity-build"
deployment identity-build > "$work/solguficky-hub/templates/identity-build/deployment.yaml"
assert_fails "a leaked build step" "identity-build: workload is not one of the chart services" "$work"

work=$(tree stateful-infrastructure)
mkdir -p "$work/solguficky-hub/templates/postgres"
deployment postgres | sed 's/kind: "Deployment"/kind: "StatefulSet"/' > "$work/solguficky-hub/templates/postgres/statefulset.yaml"
assert_fails "PostgreSQL inside the chart" "postgres: workload kind StatefulSet" "$work"

work=$(tree missing-service)
rm -r "$work/solguficky-hub/templates/notifications"
assert_fails "a service missing from the chart" "notifications: chart service has no workload" "$work"

work=$(tree topology-post-hook)
sed -i '0,/pre-install,pre-upgrade/s//post-install,post-upgrade/' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
assert_fails "the topology Job as a post-hook" "jetstream-topology: Job must be a pre-install,pre-upgrade hook, got post-install,post-upgrade" "$work"

work=$(tree topology-input-not-hook)
sed -i '/^  name: "jetstream-topology-files"/{n;d}' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
sed -i '/^  name: "jetstream-topology-files"/{n;d}' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
assert_fails "a topology input outside the hook" "jetstream-topology: ConfigMap" "$work"

work=$(tree topology-input-same-weight)
sed -i 's/hook-weight: "-10"/hook-weight: "0"/' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
assert_fails "a topology input created no earlier than the Job" "jetstream-topology: ConfigMap jetstream-topology-files" "$work"

work=$(tree topology-input-missing)
sed -i '/^kind: "ConfigMap"/,$d' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
sed -i '$d' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
assert_fails "a topology Job reading an input the chart does not render" "jetstream-topology: Job reads jetstream-topology-files" "$work"

work=$(tree topology-restarts)
sed -i 's/restartPolicy: "Never"/restartPolicy: "OnFailure"/' "$work/solguficky-hub/templates/jetstream-topology/jetstream-topology.yaml"
assert_fails "a topology Job restarting in place" "jetstream-topology: Job pod must set restartPolicy: Never" "$work"

work=$(tree topology-missing)
rm -r "$work/solguficky-hub/templates/jetstream-topology"
assert_fails "the topology Job missing from the chart" "jetstream-topology: chart has no hook Job" "$work"

values() {
    printf 'parameters:\n  identity:\n    identity_image: "identity:latest"\n'
    printf 'secrets:\n  identity:\n    identity_db: %s\n    nats: ""\n' "$1"
    printf 'config:\n  identity:\n    IDENTITY_GRPC_ADDR: ":50051"\n'
}

assert_values_pass() {
    if output=$("$python" "$check" --values "$2" 2>&1); then
        echo "ok   $1"
    else
        echo "FAIL $1: expected success, got:"
        echo "$output" | sed 's/^/     /'
        failed=1
    fi
}

assert_values_fail() {
    if output=$("$python" "$check" --values "$3" 2>&1); then
        echo "FAIL $1: expected failure, got success"
        failed=1
    elif echo "$output" | grep -qF -- "$2"; then
        echo "ok   $1"
    else
        echo "FAIL $1: failure does not name '$2':"
        echo "$output" | sed 's/^/     /'
        failed=1
    fi
}

values '""' > "$scratch/values-empty.yaml"
assert_values_pass "secrets without values pass, config values are allowed" "$scratch/values-empty.yaml"

values '"postgresql://leaked"' > "$scratch/values-leaked.yaml"
assert_values_fail "a secret with a value in the chart" "secret 'identity.identity_db' has a value" "$scratch/values-leaked.yaml"

if [ "$failed" -ne 0 ]; then
    echo "check-chart-test: some cases failed"
    exit 1
fi
echo "check-chart-test: all cases passed"
