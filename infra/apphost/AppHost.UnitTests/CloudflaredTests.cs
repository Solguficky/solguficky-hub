using System.Text.RegularExpressions;
using AppHost.Configuration;
using AppHost.Configuration.Services;
using AppHost.UnitTests.TestUtilities;
using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Aspire.Hosting.Testing;
using Microsoft.Extensions.Configuration;
using Shouldly;
using Xunit;

using R = AppHost.Configuration.AppHostNames.Resources;

namespace AppHost.UnitTests;

/// <summary>
/// Туннель публичного входа (ADR-090, заменяет ADR-071): наружу — только
/// точные пары host + path экрана зала и Mini App, узел живёт только в чарте,
/// токен — секрет среды. Число реплик по ключу values и отрендеренные правила
/// держит проверка чарта (tools/apphost/check-chart.py).
/// </summary>
[Collection(RealAppHostCollection.Name)]
public class CloudflaredTests
{
    private const string AuctionId = "0190c0de-0000-7000-8000-000000000001";
    private const string LotId = "0190c0de-0000-7000-8000-000000000002";

    /// <summary>
    /// Пути — маршруты <c>ScreenRoutes</c> Auction: страница, её ресурсы, поток и
    /// изображение лота.
    /// </summary>
    [Theory]
    [InlineData("/screen/assets/screen.js")]
    [InlineData($"/screen/{AuctionId}")]
    [InlineData($"/screen/{AuctionId}/")]
    [InlineData($"/screen/{AuctionId}/events")]
    [InlineData($"/screen/{AuctionId}/lots/{LotId}/images/v1")]
    public void Ingress_ScreenRoutes_PassThroughToAuction(string path) =>
        Regex.IsMatch(path, TunnelIngress.ScreenPath).ShouldBeTrue();

    [Theory]
    [InlineData("/app/rewind/")]
    [InlineData("/app/rewind")]
    [InlineData("/app/rewind/app.js")]
    [InlineData("/app/rewind/style.css")]
    [InlineData("/app/api/rewind/2026")]
    public void Ingress_AppRoutes_PassThroughToMiniApp(string path) =>
        Regex.IsMatch(path, TunnelIngress.AppPath).ShouldBeTrue();

    /// <summary>
    /// cloudflared ищет совпадение пути без неявного якоря, поэтому
    /// <c>/x/screen/y</c> ловит правило без <c>^</c>. Шаблон — литерал с якорем, и
    /// .NET Regex судит о нём так же, как RE2 cloudflared. Маршруты одного
    /// origin не подходят под путь другого, health и gRPC не открыты.
    /// </summary>
    [Theory]
    [InlineData("/health")]
    [InlineData("/healthz")]
    [InlineData("/")]
    [InlineData("/screen")]
    [InlineData("/app")]
    [InlineData("/Screen/assets/screen.js")]
    [InlineData("/x/screen/y")]
    [InlineData("/x/app/rewind/")]
    [InlineData("/auction.v1.AuctionService/GetLot")]
    [InlineData("/grpc.health.v1.Health/Check")]
    public void Ingress_OtherPaths_FallOutsideBothPairs(string path)
    {
        Regex.IsMatch(path, TunnelIngress.ScreenPath).ShouldBeFalse();
        Regex.IsMatch(path, TunnelIngress.AppPath).ShouldBeFalse();
    }

    [Fact]
    public void Ingress_HasExactHostAndPathPairsForBothServices()
    {
        var config = TunnelIngress.Config;
        var screenRule =
            $"  - hostname: {TunnelIngress.ScreenHostnameValue}\n"
            + $"    path: {TunnelIngress.ScreenPath}\n"
            + "    service: http://auction-service:8080\n";
        var appRule =
            $"  - hostname: {TunnelIngress.AppHostnameValue}\n"
            + $"    path: {TunnelIngress.AppPath}\n"
            + "    service: http://mini-app-service:8080\n";

        config.ShouldStartWith(
            "ingress:\n{{ if eq (toString (dig `enabled` `cloudflared` false .Values.AsMap)) `true` }}"
        );
        config.ShouldContain(TunnelIngress.HostnameGuards);
        config.ShouldContain(screenRule);
        config.ShouldContain(appRule);
        config.ShouldContain(
            "  - service: http_status:404\n{{ else }}  - service: http_status:404\n{{ end }}"
        );
        config.ShouldEndWith("  - service: http_status:404\n{{ end }}");
        config.ShouldNotContain("http://mini-app-service:8081");
        config.ShouldNotContain("http://auction-service:8081");
    }

    /// <summary>
    /// Выключатель app условный: без <c>enabled.mini_app: true</c> остаётся
    /// маршрут экрана зала с его SSE, а правило app и перекрёстные пары уходят в
    /// 404. Порядок правила — хост и путь вместе до общего 404.
    /// </summary>
    [Fact]
    public void Ingress_AppRouteIsConditionalAndScreenStaysIndependent()
    {
        var config = TunnelIngress.Config;
        var screenAt = config.IndexOf(TunnelIngress.ScreenPath, StringComparison.Ordinal);
        var conditionalAt = config.IndexOf(TunnelIngress.AppEnabledStart, screenAt, StringComparison.Ordinal);
        var appAt = config.IndexOf(TunnelIngress.AppPath, conditionalAt, StringComparison.Ordinal);
        var endAt = config.IndexOf(TunnelIngress.AppEnabledEnd, appAt, StringComparison.Ordinal);
        var notFoundAt = config.IndexOf("http_status:404", endAt, StringComparison.Ordinal);

        screenAt.ShouldBeGreaterThanOrEqualTo(0);
        conditionalAt.ShouldBeGreaterThan(screenAt);
        appAt.ShouldBeGreaterThan(conditionalAt);
        endAt.ShouldBeGreaterThan(appAt);
        notFoundAt.ShouldBeGreaterThan(endAt);
        TunnelIngress.AppEnabledStart.ShouldContain("enabled");
        TunnelIngress.AppEnabledStart.ShouldContain("mini_app");
    }

    [Fact]
    public void Ingress_ChecksumUsesRenderedConfigMapRules()
    {
        CloudflaredSetup.IngressChecksumAnnotation.ShouldBe("checksum/ingress");
        CloudflaredSetup.IngressChecksumExpression.ShouldContain(
            "include (print $.Template.BasePath `/cloudflared/ingress.yaml`) . | sha256sum");
        CloudflaredSetup.IngressChecksumExpression.ShouldNotContain("TunnelIngress");
    }

    [Fact]
    public void Ingress_OriginsPointToBothRenderedServices()
    {
        TunnelIngress.Origin.ShouldBe("http://auction-service:8080");
        TunnelIngress.MiniAppOrigin.ShouldBe("http://mini-app-service:8080");
        TunnelIngress.Config.ShouldContain(TunnelIngress.Origin);
        TunnelIngress.Config.ShouldContain(TunnelIngress.MiniAppOrigin);
    }

    /// <summary>
    /// Токен — только переменной окружения из секретного параметра: в аргументах
    /// он попал бы в спецификацию пода открытым текстом. Имена хостов — свои
    /// несекретные параметры чарта, а не константы.
    /// </summary>
    [Fact]
    public async Task Publish_Tunnel_ReadsTokenFromSecretAndHostnamesFromValues()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var builder = await DistributedApplicationTestingBuilder.CreateAsync<Projects.AppHost>(
            ["--operation", "publish", "--publisher", "default", "--output-path", Path.GetTempPath()],
            cancellationToken);
        var tunnel = builder.Resources.Single(resource => resource.Name == R.Cloudflared);

        var image = tunnel.Annotations.OfType<ContainerImageAnnotation>().ShouldHaveSingleItem();
        image.Registry.ShouldBe("docker.io");
        image.Image.ShouldBe("cloudflare/cloudflared");
        image.SHA256.ShouldNotBeNullOrEmpty();

        var environment = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var callback in tunnel.Annotations.OfType<EnvironmentCallbackAnnotation>())
        {
            await callback.Callback(new EnvironmentCallbackContext(builder.ExecutionContext, tunnel, environment, cancellationToken));
        }

        var token = environment["TUNNEL_TOKEN"].ShouldBeOfType<ParameterResource>();
        token.Secret.ShouldBeTrue();
        var screenHost = environment["CLOUDFLARED_SCREEN_HOSTNAME"].ShouldBeOfType<ParameterResource>();
        screenHost.Name.ShouldBe("screen-hostname");
        screenHost.Secret.ShouldBeFalse();
        var appHost = environment["CLOUDFLARED_APP_HOSTNAME"].ShouldBeOfType<ParameterResource>();
        appHost.Name.ShouldBe("app-hostname");
        appHost.Secret.ShouldBeFalse();

        var args = new List<object>();
        foreach (var callback in tunnel.Annotations.OfType<CommandLineArgsCallbackAnnotation>())
        {
            await callback.Callback(new CommandLineArgsCallbackContext(args, tunnel, cancellationToken));
        }

        args.ShouldBe(["tunnel", "--config", "/etc/cloudflared/config.yml", "run"]);
    }

    /// <summary>
    /// Ни один профиль запуска туннелем не владеет: новый профиль попадает в
    /// проверку сам, из appsettings.
    /// </summary>
    [Fact]
    public void RunProfiles_DoNotOwnTheTunnel()
    {
        var configuration = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json")
            .Build();
        var publish = ProfileResolver.PublishProfile(configuration).ShouldNotBeNull();

        var owners = configuration.GetSection("Topology:Profiles").GetChildren()
            // Без учёта регистра — как граф сравнивает имена узлов.
            .Where(profile => profile.GetSection("Services").GetChildren()
                .Any(service => string.Equals(service.Value, R.Cloudflared, StringComparison.OrdinalIgnoreCase)))
            .Select(profile => profile.Key);

        owners.ShouldBe([publish.Name]);
    }

    /// <summary>
    /// Явный запуск профиля чарта или среза с туннелем отказывает до старта, а не
    /// поднимает cloudflared на машине разработчика. Токены ботов разные, иначе
    /// профиль отказал бы раньше, на их проверке.
    /// </summary>
    [Theory]
    [InlineData("--profile", "cluster")]
    [InlineData("--run-services", R.Cloudflared)]
    public async Task Run_Tunnel_IsRefused(string option, string value)
    {
        string[] args = option == "--profile"
            ?
            [
                option, value,
                "--Parameters:hub-bot-token=1:hub",
                "--Parameters:auction-bot-token=2:auction",
                "--Parameters:support-bot-token=3:support",
            ]
            : ["--profile", "cluster", option, value];

        var exception = await Should.ThrowAsync<InvalidOperationException>(
            () => GraphSnapshot.RenderAsync(args, TestContext.Current.CancellationToken));

        exception.Message.ShouldContain("runs only in the cluster chart");
    }
}
