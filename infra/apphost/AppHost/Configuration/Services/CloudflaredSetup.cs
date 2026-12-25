using AppHost.Configuration.Publish;
using AppHost.Configuration.Topology;
using Aspire.Hosting.Kubernetes.Resources;

namespace AppHost.Configuration.Services;

/// <summary>
/// Публичный вход в кластер — Cloudflare Tunnel только к точным парам
/// <c>host + path</c> (ADR-090, заменяет ADR-071): экран зала и Mini App,
/// на остальное — 404 от самого cloudflared. Узел живёт только в чарте: в
/// <c>aspire run</c> экран открывается по адресу, который публикует Aspire, и
/// туннель не поднимается.
/// </summary>
internal static class CloudflaredSetup
{
    // Публичный образ Cloudflare по digest индекса (ADR-055): тег — для чтения
    // человеком, тянется образ по digest. Пользователь образа — distroless
    // nonroot, entrypoint — `cloudflared --no-autoupdate`.
    private const string Image = "cloudflare/cloudflared";
    private const string Tag = "2026.9.3";
    private const string Digest = "072c067d25ccbe61d46e18f0d0723255f2bb5304f7317caa95b27031520ff92c";
    private const long ImageUser = 65532;

    // Порт метрик cloudflared. Service у туннеля нет, порт нужен только пробам.
    private const int MetricsPort = 2000;
    private const string MetricsAddress = "0.0.0.0:2000";

    private const string ConfigMount = "/etc/cloudflared";

    /// <summary>Имя ConfigMap с правилами — оно же имя файла шаблона в чарте.</summary>
    public const string IngressConfigMap = "cloudflared-ingress";

    /// <summary>
    /// Аннотация переката пода туннеля: SHA-256 отрендеренного ConfigMap правил,
    /// а не строки C#, поэтому смена хоста в values или включение app её меняет.
    /// </summary>
    public const string IngressChecksumAnnotation = "checksum/ingress";

    public const string IngressChecksumExpression =
        "{{ include (print $.Template.BasePath `/cloudflared/ingress.yaml`) . | sha256sum }}";

    // Все пробы — TCP на порт метрик, а не `/ready`, который отвечает 200 только
    // при живом соединении с Cloudflare. Трафик к поду через Service не идёт,
    // поэтому readiness ничего не маршрутизирует, а на `/ready` она держала бы
    // `helm --wait` всего релиза, пока лежит сеть Cloudflare или не применена
    // NetworkPolicy. Потерю соединения cloudflared переживает сам
    // переподключением, и рестарт пода на ней ничего бы не дал.
    private static readonly ClusterWorkload Cluster = new(
        RunAsUser: ImageUser,
        CpuRequest: "10m",
        MemoryRequest: "32Mi",
        CpuLimit: "200m",
        MemoryLimit: "128Mi",
        Probe: new TcpProbe(MetricsPort),
        Switched: true);

    /// <summary>
    /// Локального узла нет: туннелю без токена среды нечего делать на машине
    /// разработчика, а с токеном он открыл бы её экран в интернет. Профиль запуска
    /// узлом не владеет, и сюда приводит только явный <c>--profile cluster</c> или
    /// <c>--run-services cloudflared</c>.
    /// </summary>
    public static IResourceBuilder<ContainerResource> Configure(ServiceGraphContext context) =>
        throw new InvalidOperationException(
            $"'{AppHostNames.Resources.Cloudflared}' runs only in the cluster chart (ADR-090): "
                + "aspire run serves the hall screen on the address Aspire publishes.");

    /// <summary>
    /// Токен туннеля — секрет среды, разный в test и prod; cloudflared читает его
    /// из <c>TUNNEL_TOKEN</c>, поэтому в аргументах и спецификации пода его нет.
    /// Правила — ConfigMap чарта, смонтированный файлом: туннель управляется
    /// локально, и правила из дашборда Cloudflare он не берёт. Имена хостов
    /// задают values среды через несекретные параметры чарта
    /// <c>screen-hostname</c> и <c>app-hostname</c>.
    /// </summary>
    public static IResourceBuilder<ContainerResource> Publish(ServiceGraphContext context)
    {
        var token = context.Builder.AddParameter("cloudflared-tunnel-token", secret: true);
        var screenHostname = context.Builder.AddParameter("screen-hostname");
        var appHostname = context.Builder.AddParameter("app-hostname");

        return context.Builder
            .AddContainer(AppHostNames.Resources.Cloudflared, Image, Tag)
            .WithImageRegistry("docker.io")
            .WithImageSHA256(Digest)
            .WithArgs("tunnel", "--config", $"{ConfigMount}/{TunnelIngress.FileName}", "run")
            .WithEnvironment("TUNNEL_TOKEN", token)
            .WithEnvironment("TUNNEL_METRICS", MetricsAddress)
            // Эти две переменные cloudflared не читает: параметры нужны, чтобы
            // ключи screen_hostname и app_hostname попали в values.yaml среды,
            // а сами правила берут их из .Values.config.cloudflared в шаблоне.
            .WithEnvironment("CLOUDFLARED_SCREEN_HOSTNAME", screenHostname)
            .WithEnvironment("CLOUDFLARED_APP_HOSTNAME", appHostname)
            .AsClusterWorkload(Cluster)
            .PublishAsKubernetesService(kubernetes =>
            {
                var rules = new ConfigMap();
                rules.Metadata.Name = IngressConfigMap;
                rules.Data[TunnelIngress.FileName] = TunnelIngress.Config;
                kubernetes.AdditionalResources.Add(rules);

                var pod = kubernetes.Workload.PodTemplate;
                // Правка правил меняет шаблон пода, и Kubernetes перекатывает под:
                // смонтированный файл cloudflared перечитывает только на старте.
                // Сумма считается по отрендеренному ConfigMap, а не по строке C#:
                // смена хоста в values или включение app обязана перекатить под.
                pod.Metadata.Annotations[CloudflaredSetup.IngressChecksumAnnotation] =
                    CloudflaredSetup.IngressChecksumExpression;
                pod.Spec.Volumes.Add(new VolumeV1
                {
                    Name = "ingress",
                    ConfigMap = new ConfigMapVolumeSourceV1 { Name = IngressConfigMap },
                });
                foreach (var container in pod.Spec.Containers)
                {
                    container.VolumeMounts.Add(new VolumeMountV1 { Name = "ingress", MountPath = ConfigMount, ReadOnly = true });
                }
            });
    }
}

/// <summary>
/// Правила туннеля (ADR-090, A2-Б): точные пары host + path для экрана зала и
/// Mini App, на всё остальное — 404 от самого cloudflared. Перекрёстные пары
/// (<c>screen-хост + /app/</c>, <c>app-хост + /screen/</c>), <c>/health</c>,
/// gRPC и прочие пути не совпадают ни с одной парой и получают 404. Правило
/// <c>app</c> рендерится только при <c>enabled.mini_app: true</c>: выключение
/// Mini App оставляет маршрут экрана зала и его SSE нетронутыми. Путь —
/// регулярное выражение Go без неявного якоря, поэтому <c>^</c> обязателен.
/// </summary>
internal static class TunnelIngress
{
    public const string FileName = "config.yml";

    public const string ScreenPath = "^/screen/";
    public const string AppPath = "^/app/";

    public const string ScreenHostnameValue = "{{ $screenHost }}";
    public const string AppHostnameValue = "{{ $appHost }}";

    // Условие Helm-шаблона: маршрут Mini App есть только у включённого workload.
    public const string AppEnabledStart =
        "{{ if eq (toString (dig `enabled` `mini_app` false .Values.AsMap)) `true` }}";
    public const string AppEnabledEnd = "{{ end }}";

    // Имена хостов — данные среды, но пустое имя, не DNS-имя или совпадение
    // двух хостов ломает изоляцию origin: тогда оба маршрута открываются на
    // одном домене (или значение ломает вложенный YAML cloudflared). Шаблон
    // отказывает в рендере до выкладки, а не молча открывает лишнее.
    private const string HostnamePattern =
        "^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$";

    public const string HostnameGuards =
        "{{ $screenHost := trim (toString .Values.config.cloudflared.screen_hostname) }}"
        + "{{ $appHost := trim (toString .Values.config.cloudflared.app_hostname) }}"
        + "{{ if not (regexMatch `" + HostnamePattern + "` $screenHost) }}"
        + "{{ fail `cloudflared screen_hostname must be a lowercase DNS hostname` }}{{ end }}"
        + "{{ if not (le (len $screenHost) 253) }}"
        + "{{ fail `cloudflared screen_hostname must be at most 253 characters` }}{{ end }}"
        + AppEnabledStart
        + "{{ if not (regexMatch `" + HostnamePattern + "` $appHost) }}"
        + "{{ fail `cloudflared app_hostname must be a lowercase DNS hostname when mini-app is enabled` }}{{ end }}"
        + "{{ if not (le (len $appHost) 253) }}"
        + "{{ fail `cloudflared app_hostname must be at most 253 characters` }}{{ end }}"
        + "{{ if eq $screenHost $appHost }}"
        + "{{ fail `cloudflared screen_hostname and app_hostname must differ` }}{{ end }}"
        + AppEnabledEnd;

    public static readonly string Origin =
        $"http://{AppHostNames.Resources.Auction}-service:{AuctionSetup.ContainerHttpPort}";

    public static readonly string MiniAppOrigin =
        $"http://{AppHostNames.Resources.MiniApp}-service:{MiniAppSetup.ContainerHttpPort}";

    public static readonly string Config =
        "ingress:\n"
        + "{{ if eq (toString (dig `enabled` `cloudflared` false .Values.AsMap)) `true` }}"
        + HostnameGuards
        + $"  - hostname: {ScreenHostnameValue}\n"
        + $"    path: {ScreenPath}\n"
        + $"    service: {Origin}\n"
        + AppEnabledStart
        + $"  - hostname: {AppHostnameValue}\n"
        + $"    path: {AppPath}\n"
        + $"    service: {MiniAppOrigin}\n"
        + AppEnabledEnd
        + "  - service: http_status:404\n"
        + "{{ else }}"
        + "  - service: http_status:404\n"
        + "{{ end }}";
}
