using AppHost.Configuration;
using AppHost.Configuration.Models;
using AppHost.Configuration.Services;
using AppHost.Configuration.Topology;
using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Microsoft.Extensions.Configuration;
using Shouldly;
using Xunit;

using static AppHost.UnitTests.TestUtilities.TestMappings;

namespace AppHost.UnitTests;

/// <summary>
/// HTTP-граница Mini App (ADR-090, A1-А) на настоящем setup узла: отдельный
/// процесс из пакета ботов, одна Identity, свой минимальный токен вызывающего
/// и внешний снимок с синтетической фикстурой; NATS, Meetups и Auction не
/// получает.
/// </summary>
public class MiniAppWiringTests
{
    private const string MiniApp = AppHostNames.Resources.MiniApp;
    private const string Identity = AppHostNames.Resources.Identity;
    private const string Key =
        "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    private static readonly DistributedApplicationExecutionContext RunMode =
        new(DistributedApplicationOperation.Run);

    [Fact]
    public void MiniAppProfile_OwnsTheAppWithIdentity()
    {
        var configuration = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json")
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Topology:Profile"] = "mini-app",
            })
            .Build();

        var profile = ProfileResolver.Resolve(configuration);

        profile.Services.Order(StringComparer.Ordinal).ShouldBe([Identity, MiniApp]);
        profile.Infrastructure.Order(StringComparer.Ordinal).ShouldBe(["postgres"]);
    }

    [Fact]
    public async Task MiniApp_GetsOnlyItsOwnVariables()
    {
        var (app, _) = Materialize();
        var environment = await EnvironmentAsync(app);

        environment.Keys.Order(StringComparer.Ordinal).ShouldBe(
        [
            "IDENTITY_GRPC_URL",
            "MINI_APP_PORT",
            "MINI_APP_SERVICE_TOKEN",
            "REWIND_INIT_DATA_KEY",
            "REWIND_SNAPSHOT_PATH",
            "REWIND_SNAPSHOT_REVISION",
        ]);
        ((EndpointReference)environment["IDENTITY_GRPC_URL"]).Resource.Name.ShouldBe(Identity);
        environment["MINI_APP_SERVICE_TOKEN"].ShouldBeOfType<ParameterResource>()
            .Name.ShouldBe("mini-app-service-token");
        environment.ShouldNotContainKey("BOT_TOKEN");
        environment.ShouldNotContainKey("BOT_SERVICE_TOKEN");
        environment.ShouldNotContainKey("BOT_NATS_URL");
        environment.ShouldNotContainKey("MEETUPS_GRPC_URL");
        environment.ShouldNotContainKey("AUCTION_GRPC_URL");
    }

    [Fact]
    public async Task MiniApp_PresentsTheTokenIdentityAccepts()
    {
        var (app, context) = Materialize();
        var environment = await EnvironmentAsync(app);

        environment["MINI_APP_SERVICE_TOKEN"]
            .ShouldBeSameAs(context.ServiceToken(MiniApp).Resource);
    }

    [Fact]
    public async Task MiniApp_PointsAtTheSyntheticFixtureAndReadsTheConfiguredKey()
    {
        var (app, _) = Materialize();
        var environment = await EnvironmentAsync(app);

        var snapshotPath = environment["REWIND_SNAPSHOT_PATH"].ShouldBeOfType<string>();
        snapshotPath.Replace('\\', '/').ShouldEndWith(
            "fixtures/rewind/snapshot.synthetic.json");

        var key = environment["REWIND_INIT_DATA_KEY"].ShouldBeOfType<ParameterResource>();
        key.Name.ShouldBe("rewind-init-data-key");
        key.Secret.ShouldBeTrue();
        (await key.GetValueAsync(TestContext.Current.CancellationToken)).ShouldBe(Key);
        environment["REWIND_SNAPSHOT_REVISION"].ShouldBe("local");
    }

    [Fact]
    public void MiniApp_WaitsForIdentity()
    {
        var (app, _) = Materialize();

        var awaited = app.Annotations.OfType<WaitAnnotation>()
            .Select(wait => wait.Resource.Name)
            .ToArray();

        awaited.ShouldContain(Identity);
    }

    private static (IResource App, ServiceGraphContext Context) Materialize()
    {
        var builder = DistributedApplication.CreateBuilder(
            new DistributedApplicationOptions { Args = [], DisableDashboard = true });

        // Та же очистка, что в SupportBotWiringTests: тест видит только свою
        // топологию и настроенный ключ проверки initData.
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Topology:Profiles:mini-app:Services:0"] = Identity,
            ["Topology:Profiles:mini-app:Services:1"] = MiniApp,
            ["Topology:Profiles:mini-app:Infrastructure:0"] = "postgres",
            [MiniAppSetup.InitDataKeyConfigKey] = Key,
        });

        var profile = new ProfileConfig
        {
            Name = "mini-app",
            Services = [Identity, MiniApp],
            Infrastructure = ["postgres"],
        };
        var graph = new ServiceGraph(builder, profile);
        ServiceGraphContext? captured = null;

        graph.AddInfrastructure("postgres", context => context.Builder.AddConnectionString("postgres"), LocalOnly);
        graph.AddService(
            Identity,
            [],
            context => context.Builder
                .AddContainer(Identity, "busybox")
                .WithHttpEndpoint(targetPort: 50051, name: AppHostNames.Endpoints.Grpc),
            LocalOnly);
        graph.AddService(MiniApp, [Identity], context =>
        {
            captured = context;
            return MiniAppSetup.Configure(context);
        }, LocalOnly);
        graph.Build();

        return (builder.Resources.Single(resource => resource.Name == MiniApp), captured!);
    }

    private static async Task<Dictionary<string, object>> EnvironmentAsync(IResource resource)
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var environment = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var callback in resource.Annotations.OfType<EnvironmentCallbackAnnotation>())
        {
            await callback.Callback(new EnvironmentCallbackContext(RunMode, resource, environment, cancellationToken));
        }

        return environment;
    }
}
