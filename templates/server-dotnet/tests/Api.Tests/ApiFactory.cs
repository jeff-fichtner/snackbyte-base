using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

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

    public ApiFactory(
        AppEnvironment? environment = null,
        string? contentRoot = null,
        string hostEnvironment = "Development",
        Action<IEndpointRouteBuilder>? endpoints = null)
    {
        _environment = environment ?? AppEnvironment.Local;
        _contentRoot = contentRoot;
        _hostEnvironment = hostEnvironment;
        _endpoints = endpoints;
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
