using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Api.Tests;

/// <summary>In an app that has sign-in, added the way the framework documents it.</summary>
public class NoBodyTests
{
    [Theory]
    [InlineData(null, HttpStatusCode.Unauthorized)]
    [InlineData("Test", HttpStatusCode.OK)]
    public async Task ARequestWithoutABody_IsAuthorizedByTheEndpointItReaches(string? authorization, HttpStatusCode status)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseKestrel(options => options.Listen(IPAddress.Loopback, 0));
        builder.Services.AddNoBodyRouting().AddAuthorization();
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, AnyHeader>("Test", null);
        await using var app = builder.Build();
        app.UseNoBodyRouting();
        app.MapPost("/optional", (Note? note) => note?.Text ?? "none").RequireAuthorization();
        app.MapFallback(() => Results.NotFound());
        await app.StartAsync();
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        if (authorization is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(authorization);
        }

        var response = await client.PostAsync("/optional", null);

        Assert.Equal(status, response.StatusCode);
    }

    private sealed record Note(string Text);

    /// <summary>Signs in whoever sends an Authorization header.</summary>
    private sealed class AnyHeader(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.ContainsKey("Authorization"))
            {
                return Task.FromResult(AuthenticateResult.NoResult());
            }

            var user = new ClaimsPrincipal(new ClaimsIdentity([], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(user, Scheme.Name)));
        }
    }
}
