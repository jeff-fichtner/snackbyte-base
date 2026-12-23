using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;

namespace Api.Tests;

/// <summary>
/// Input an endpoint's parameters refuse is answered in the shape of every other error, whatever the
/// host environment.
/// </summary>
public sealed class RefusedInputTests
{
    [Theory]
    [InlineData("Production")]
    [InlineData("Development")]
    public async Task ARefusedQuery_NamesTheFieldAndWhy(string hostEnvironment)
    {
        await AssertRefused(Get("/api/devices?severity=Low&limit=x"), "query.limit: Input should be a valid Int32", hostEnvironment);
    }

    [Theory]
    [InlineData("Production")]
    [InlineData("Development")]
    public async Task ARefusedPath_NamesTheFieldAndWhy(string hostEnvironment)
    {
        await AssertRefused(Get("/api/devices/first"), "path.number: Input should be a valid Int32", hostEnvironment);
    }

    [Theory]
    [InlineData("Production")]
    [InlineData("Development")]
    public async Task ARefusedBody_NamesTheFieldAndWhy(string hostEnvironment)
    {
        await AssertRefused(
            Post("""{"name":"Door","owner":{"floor":"x"}}"""),
            "body.owner.floor: Input should be a valid Int32",
            hostEnvironment);
    }

    [Theory]
    [InlineData("/api/devices?limit=1", "query.severity: Field required")]
    [InlineData("/api/devices?severity=Purple", "query.severity: Input should be one of Low, High")]
    [InlineData("/api/devices?severity=Low&page-size=x", "query.page-size: Input should be a valid Int32")]
    [InlineData("/api/devices?severity=Low&ids=1&ids=x", "query.ids: Input should be a valid Int32")]
    [InlineData("/api/grouped/x?Limit=1", "path.Number: Input should be a valid Int32")]
    [InlineData("/api/grouped/1?Limit=x", "query.Limit: Input should be a valid Int32")]
    [InlineData("/api/grouped/1?Limit=1&page-size=x", "query.page-size: Input should be a valid Int32")]
    public async Task AFieldIsNamedByWhereItWasSent(string path, string error)
    {
        await AssertRefused(Get(path), error);
    }

    [Fact]
    public async Task ARefusedHeader_IsNamedByItsHeader()
    {
        var request = Get("/api/devices?severity=Low");
        request.Headers.Add("X-Depth", "deep");

        await AssertRefused(request, "header.X-Depth: Input should be a valid Int32");
    }

    [Theory]
    [InlineData("""{"owner":{"floor":1}}""", "body.name: Field required")]
    [InlineData("""{"name":"Door","owner":{}}""", "body.owner.floor: Field required")]
    [InlineData("{}", "body.name: Field required; body.owner: Field required")]
    [InlineData("""{"name":"Door","owner":{"floor":1},"rules":[1,"x"]}""", "body.rules.1: Input should be a valid Int32")]
    [InlineData("""{"name":"Door","owner":{"floor":1},"size":"x"}""", "body.size: Input should be a valid Int32")]
    [InlineData("""{"name":"Door","owner":{"floor":1},"on.off":"x"}""", "body.on.off: Input should be a valid Boolean")]
    [InlineData("[]", "body: Input should be a valid Device")]
    [InlineData("null", "body: Field required")]
    [InlineData("", "body: Field required")]
    [InlineData("{name}", "body: Invalid JSON at line 1, byte 2: 'n' is an invalid start of a property name. Expected a '\"'.")]
    public async Task ARefusedBody_NamesTheFieldItHolds(string body, string error)
    {
        await AssertRefused(Post(body), error);
        await AssertRefused(Post(body, "/api/devices/inferred"), error);
    }

    [Theory]
    [InlineData("""{"count":"x"}""", "body.count: Input should be a valid Int32")]
    [InlineData("""{"count":1,"day":"soon"}""", "body.day: Input should be a valid DateOnly")]
    [InlineData("""{"count":1,"parts":[{"count":1},{"count":"x"}]}""", "body.parts.1.count: Input should be a valid Int32")]
    [InlineData("""{"count":1,"labels":{"a":1,"b":"x"}}""", "body.labels.b: Input should be a valid Int32")]
    [InlineData("""{"count":1,"parts":"x"}""", "body.parts: Input should be a valid List")]
    [InlineData("""{"count":1,"severity":"Purple"}""", "body.severity: Input should be a valid Severity")]
    public async Task ARefusedFieldOfARecord_IsDescribedByItsOwnType(string body, string error)
    {
        await AssertRefused(Post(body, "/api/orders"), error);
    }

    [Fact]
    public async Task ABodyThatIsNotUtf8_IsRefusedAsABody()
    {
        var request = Post("");
        request.Content = new ByteArrayContent([.. "{\"name\":\""u8, 0xff, .. "\"}"u8]);
        request.Content.Headers.ContentType = new("application/json");

        await AssertRefused(request, "body.name: Input should be a valid String");
    }

    [Fact]
    public async Task AMissingFile_IsNamedInTheBody()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/upload")
        {
            Content = new MultipartFormDataContent { { new StringContent("1"), "floor" } },
        };

        await AssertRefused(request, "body.plan: Field required");
    }

    [Fact]
    public async Task AFormWithNoBody_NamesTheFieldItLacks()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/form")
        {
            Content = new FormUrlEncodedContent([]),
        };

        await AssertRefused(request, "body.floor: Field required");
    }

    [Fact]
    public async Task ARefusedFormField_IsNamedInTheBody()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/form")
        {
            Content = new FormUrlEncodedContent([new("floor", "x")]),
        };

        await AssertRefused(request, "body.floor: Input should be a valid Int32");
    }

    [Fact]
    public async Task ARefusedValueThatLooksLikeAMessage_DoesNotChangeTheField()
    {
        var value = Uri.EscapeDataString("Required parameter \"int other\" was not provided from header.\n");

        await AssertRefused(
            Get($"/api/devices?severity=Low&limit={value}"),
            "query.limit: Input should be a valid Int32");
    }

    [Fact]
    public async Task AnEndpointsOwnBadRequestException_KeepsItsStatusAndMessage()
    {
        await AssertRefused(Get("/api/teapot"), "Short and stout", status: (HttpStatusCode)418);
    }

    [Fact]
    public async Task InputThatFits_ReachesTheEndpoint()
    {
        using var factory = new ApiFactory(hostEnvironment: "Production", endpoints: MapEndpoints);
        using var client = factory.CreateClient();

        var listed = await client.GetAsync("/api/devices?severity=Low&limit=2");
        var added = await client.SendAsync(Post("""{"name":"Door","owner":{"floor":1}}"""));

        Assert.Equal(HttpStatusCode.OK, listed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
    }

    private static HttpRequestMessage Get(string path)
    {
        return new HttpRequestMessage(HttpMethod.Get, path);
    }

    private static HttpRequestMessage Post(string body, string path = "/api/devices")
    {
        return new HttpRequestMessage(HttpMethod.Post, path)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
    }

    private static async Task AssertRefused(
        HttpRequestMessage request,
        string error,
        string hostEnvironment = "Production",
        HttpStatusCode status = HttpStatusCode.BadRequest)
    {
        using var factory = new ApiFactory(hostEnvironment: hostEnvironment, endpoints: MapEndpoints);
        using var client = factory.CreateClient();

        var response = await client.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();

        Assert.Equal(status, response.StatusCode);
        Assert.True(body.StartsWith('{'), $"The body is not JSON: \"{body}\"");
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        using var json = JsonDocument.Parse(body);
        var property = Assert.Single(json.RootElement.EnumerateObject());
        Assert.Equal("error", property.Name);
        Assert.Equal(error, property.Value.GetString());
    }

    private static void MapEndpoints(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/devices", (
            Severity severity,
            int? limit,
            int[] ids,
            [FromQuery(Name = "page-size")] int? pageSize,
            [FromHeader(Name = "X-Depth")] int? depth) => "listed");
        app.MapGet("/api/devices/{number}", (int number) => number);
        app.MapGet("/api/grouped/{number}", ([AsParameters] Grouped grouped) => grouped.Number);
        app.MapPost("/api/devices", ([FromBody] Device device) => device.Name);
        app.MapPost("/api/devices/inferred", (Device device) => device.Name);
        app.MapPost("/api/orders", (Order order) => order.Count);
        app.MapPost("/api/form", ([FromForm] int floor) => floor).DisableAntiforgery();
        app.MapPost("/api/upload", (IFormFile plan) => plan.Length).DisableAntiforgery();
        app.MapGet("/api/teapot", string () => throw new BadHttpRequestException("Short and stout", 418));
    }

    private enum Severity
    {
        Low,
        High,
    }

    private sealed record Order(
        int Count,
        DateOnly? Day,
        List<Order>? Parts,
        Dictionary<string, int>? Labels,
        Severity? Severity);

    private sealed record Grouped(int Number, int Limit, [FromQuery(Name = "page-size")] int? PageSize);

    private sealed class Owner
    {
        public required int Floor { get; init; }
    }

    private sealed class Device
    {
        public required string Name { get; init; }

        public required Owner Owner { get; init; }

        public int[] Rules { get; init; } = [];

        public int? Size { get; init; }

        [JsonPropertyName("on.off")]
        public bool OnOff { get; init; }
    }
}
