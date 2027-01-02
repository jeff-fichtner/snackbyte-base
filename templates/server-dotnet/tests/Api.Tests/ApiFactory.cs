using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Api.Tests;

/// <summary>
/// Starts the app in memory as a given environment identity, optionally with a web root holding a
/// built web app, so tests can stand in for any environment the build could bake, and optionally
/// with endpoints of the test's own beside the app's.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    private readonly AppEnvironment _environment;
    private readonly string? _contentRoot;
    private readonly string _hostEnvironment;
    private readonly Action<IEndpointRouteBuilder>? _endpoints;
    private readonly bool _onKestrel;
    private IHost? _kestrel;

    public ApiFactory(
        AppEnvironment? environment = null,
        string? contentRoot = null,
        string hostEnvironment = "Development",
        Action<IEndpointRouteBuilder>? endpoints = null,
        bool onKestrel = false)
    {
        _environment = environment ?? AppEnvironment.Local;
        _contentRoot = contentRoot;
        _hostEnvironment = hostEnvironment;
        _endpoints = endpoints;
        _onKestrel = onKestrel;
    }

    /// <summary>
    /// A client of the app on the server it is asked to run on. Kestrel, the one it has in production,
    /// limits a body's size, which the in-memory one does not.
    /// </summary>
    public HttpClient CreateServerClient()
    {
        var client = CreateClient();
        if (_kestrel is null)
        {
            return client;
        }

        client.Dispose();
        var addresses = _kestrel.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        return new HttpClient { BaseAddress = new Uri(addresses.Addresses.Single()) };
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(_hostEnvironment);
        if (_contentRoot is not null)
        {
            builder.UseContentRoot(_contentRoot);
        }

        builder.ConfigureServices(services => services.AddSingleton(_environment));
        if (_endpoints is not null)
        {
            builder.ConfigureServices(services => services.AddSingleton<IStartupFilter>(new AddEndpoints(_endpoints)));
        }
    }

    // The factory takes only an in-memory server for its own, so Kestrel runs beside it, on a free port.
    protected override IHost CreateHost(IHostBuilder builder)
    {
        if (!_onKestrel)
        {
            return base.CreateHost(builder);
        }

        var inMemory = builder.Build();
        builder.ConfigureWebHost(web => web.UseKestrel(options => options.Listen(IPAddress.Loopback, 0)));
        _kestrel = builder.Build();
        Start(_kestrel);
        Start(inMemory);
        return inMemory;
    }

    // Hosts of one builder share the signal that one has started, so Start alone can return too early.
    private static void Start(IHost host)
    {
        host.Start();
        var started = host.Services.GetRequiredService<IHostApplicationLifetime>().ApplicationStarted;
        if (!started.WaitHandle.WaitOne(TimeSpan.FromMinutes(1)))
        {
            throw new TimeoutException("The app did not start within a minute.");
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _kestrel?.Dispose();
        }

        base.Dispose(disposing);
    }

    /// <summary>Maps the endpoints on the app itself, so its own middleware runs in front of them.</summary>
    private sealed class AddEndpoints(Action<IEndpointRouteBuilder> endpoints) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
        {
            return app =>
            {
                next(app);
                app.UseEndpoints(endpoints);
            };
        }
    }
}
