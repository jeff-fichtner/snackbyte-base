using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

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

    [Fact]
    public async Task MissingFields_AreNamedInEveryCulture()
    {
        await AssertRefused(Post("{}", "/api/devices/semicolons"), "body.name: Field required; body.owner: Field required");
    }

    [Theory]
    [InlineData("""{"count":"x"}""", "body.count: Input should be a valid Int32")]
    [InlineData("""{"count":1,"day":"soon"}""", "body.day: Input should be a valid DateOnly")]
    [InlineData("""{"count":1,"parts":[{"count":1},{"count":"x"}]}""", "body.parts.1.count: Input should be a valid Int32")]
    [InlineData("""{"count":1,"labels":{"a":1,"b":"x"}}""", "body.labels.b: Input should be a valid Int32")]
    [InlineData("""{"count":1,"floors":{"x":"a"}}""", "body.floors.x: Input has the wrong type")]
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

    [Theory]
    [InlineData("/api/devices", "text/plain", "body: Content-Type should be application/json")]
    [InlineData("/api/devices", null, "body: Content-Type should be application/json")]
    [InlineData("/api/rooms/1", "text/plain", "body: Content-Type should be application/json")]
    [InlineData("/api/upload", "application/json", "body: Content-Type should be multipart/form-data")]
    [InlineData("/api/form", "text/plain", "body: Content-Type should be one of multipart/form-data, application/x-www-form-urlencoded")]
    [InlineData("/api/either", "text/plain", "body: Content-Type should be one of application/json, multipart/form-data")]
    public async Task ABodyOfAnotherMediaType_NamesTheOnesTaken(string path, string? mediaType, string error)
    {
        await AssertRefused(PostAs(mediaType, "{}", path), error, status: HttpStatusCode.UnsupportedMediaType);
        await AssertRefused(PostAs(mediaType, "{}", path), error, "Development", HttpStatusCode.UnsupportedMediaType);
    }

    [Theory]
    [InlineData("POST", "/api/not-a-route")]
    [InlineData("PUT", "/api/devices")]
    [InlineData("POST", "/api/rooms/first")]
    public async Task ABodyNoEndpointTakes_IsNotFoundWhateverItsMediaType(string method, string path)
    {
        var request = PostAs("text/plain", "{}", path);
        request.Method = new HttpMethod(method);

        await AssertRefused(request, "Not found", status: HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("nope")]
    [InlineData("utf-7")]
    public async Task ABodyInAnUnknownCharset_IsRefusedAsABody(string charset)
    {
        var mediaType = $"application/json; charset={charset}";
        var error = "body: Content-Type should name a known charset";

        await AssertRefused(PostAs(mediaType, "{}"), error, status: HttpStatusCode.UnsupportedMediaType);
        await AssertRefused(PostAs(mediaType, "{}"), error, "Development", HttpStatusCode.UnsupportedMediaType);
    }

    [Theory]
    [InlineData("application/json", "/api/small", false)]
    [InlineData("application/json", "/api/small", true)]
    [InlineData("application/x-www-form-urlencoded", "/api/small/form", false)]
    [InlineData("application/x-www-form-urlencoded", "/api/small/form", true)]
    [InlineData("application/octet-stream", "/api/small/stream", false)]
    public async Task ABodyOverTheSizeLimit_IsToldTheLimit(string mediaType, string path, bool chunked)
    {
        var request = PostAs(mediaType, new string('1', 11), path);
        request.Headers.TransferEncodingChunked = chunked;

        await AssertRefused(
            request,
            "body: Request body too large. The max request body size is 10 bytes.",
            status: HttpStatusCode.RequestEntityTooLarge,
            onKestrel: true);
    }

    [Theory]
    [InlineData("junk")]
    [InlineData("--zzz\r\nContent-Disposition: form-data; name=\"floor\"\r\n\r\n1")]
    public async Task AMultipartFormCutShort_IsRefusedAsABody(string form)
    {
        var mediaType = "multipart/form-data; boundary=zzz";
        var error = "body: Invalid multipart form: it ends without its closing boundary";

        await AssertRefused(PostAs(mediaType, form, "/api/upload"), error);
        await AssertRefused(PostAs(mediaType, form, "/api/form"), error, "Development");
    }

    [Theory]
    [InlineData("application/json", "{}", "/api/bare/400", HttpStatusCode.BadRequest)]
    [InlineData("application/json", "{}", "/api/bare/413", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("application/x-www-form-urlencoded", "floor=1", "/api/bare/form", HttpStatusCode.BadRequest)]
    public async Task AnEndpointsOwnBareStatus_IsLeftAsItIs(string mediaType, string body, string path, HttpStatusCode status)
    {
        using var factory = new ApiFactory(hostEnvironment: "Production", endpoints: MapEndpoints, onKestrel: true);
        using var client = factory.CreateServerClient();

        var response = await client.SendAsync(PostAs(mediaType, body, path));

        Assert.Equal(status, response.StatusCode);
        Assert.Equal("", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("application/json", "/api/own/unread/413", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("application/json", "/api/own/unread/400", HttpStatusCode.BadRequest)]
    [InlineData("multipart/form-data", "/api/own/unread/400", HttpStatusCode.BadRequest)]
    [InlineData("multipart/form-data; boundary=zzz", "/api/own/read/400", HttpStatusCode.BadRequest)]
    public async Task ABareStatusOfAnEndpointThatReadsTheBodyItself_IsLeftAsItIs(string mediaType, string path, HttpStatusCode status)
    {
        using var factory = new ApiFactory(hostEnvironment: "Production", endpoints: MapEndpoints, onKestrel: true);
        using var client = factory.CreateServerClient();

        var response = await client.SendAsync(PostAs(mediaType, "--zzz--\r\n and more", path));

        Assert.Equal(status, response.StatusCode);
        Assert.Equal("", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("text/plain")]
    [InlineData("application/json")]
    public async Task AMediaTypeDeclaredWithAParameter_IsNamedWithIt(string mediaType)
    {
        await AssertRefused(
            PostAs(mediaType, "{}", "/api/own/charset"),
            "body: Content-Type should be application/json; charset=utf-8",
            status: HttpStatusCode.UnsupportedMediaType);
    }

    [Theory]
    [InlineData("http://admin.example.com/api/admin", HttpStatusCode.UnsupportedMediaType, "body: Content-Type should be application/json")]
    [InlineData("http://other.example.org/api/admin", HttpStatusCode.NotFound, "Not found")]
    [InlineData("http://a.example.net/api/admin/any", HttpStatusCode.UnsupportedMediaType, "body: Content-Type should be application/json")]
    [InlineData("http://a.example.org/api/admin/any", HttpStatusCode.NotFound, "Not found")]
    [InlineData("http://a.example.net:81/api/admin/port", HttpStatusCode.UnsupportedMediaType, "body: Content-Type should be application/json")]
    [InlineData("http://a.example.net:82/api/admin/port", HttpStatusCode.NotFound, "Not found")]
    public async Task AnEndpointForOneHost_IsNotFoundOnAnother(string url, HttpStatusCode status, string error)
    {
        await AssertRefused(PostAs("text/plain", "{}", url), error, status: status);
    }

    [Theory]
    [InlineData("multipart/form-data", "/api/upload", "body: Missing content-type boundary.")]
    [InlineData("application/x-www-form-urlencoded", "/api/form", "body: Form value count limit 1024 exceeded.")]
    public async Task AFormThatCannotBeRead_IsToldWhy(string mediaType, string path, string error)
    {
        var form = string.Join('&', Enumerable.Range(0, 1100).Select(number => $"field{number}=1"));

        await AssertRefused(PostAs(mediaType, form, path), error);
        await AssertRefused(PostAs(mediaType, form, path), error, onKestrel: true);
    }

    [Fact]
    public async Task AFormWithoutItsAntiforgeryToken_IsNotToldTheParameter()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseKestrel(options => options.Listen(IPAddress.Loopback, 0));
        builder.Services.AddRefusedInput().AddAntiforgery();
        await using var app = builder.Build();
        app.UseRefusedInput();
        app.UseAntiforgery();
        app.MapPost("/form", ([FromForm] int floor) => floor);
        await app.StartAsync();
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };

        var response = await client.SendAsync(PostAs("application/x-www-form-urlencoded", "floor=1", "/form"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("""{"error":"body: Invalid anti-forgery token"}""", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("application/json", "/json", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("application/x-www-form-urlencoded", "/form", HttpStatusCode.RequestEntityTooLarge)]
    [InlineData("application/x-www-form-urlencoded", "/form", HttpStatusCode.BadRequest)]
    public async Task ABareStatusGivenAheadOfTheEndpoint_IsAnsweredWithoutWaitingForTheBody(
        string mediaType, string path, HttpStatusCode status)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseKestrel(options => options.Listen(IPAddress.Loopback, 0));
        builder.Services.AddRefusedInput();
        await using var app = builder.Build();
        app.UseRefusedInput();
        app.Use((HttpContext context, RequestDelegate _) =>
        {
            context.Response.StatusCode = (int)status;
            return Task.CompletedTask;
        });
        app.MapPost("/json", (Owner owner) => owner.Floor);
        app.MapPost("/form", ([FromForm] int floor) => floor).DisableAntiforgery();
        await app.StartAsync();
        using var client = new TcpClient();
        await client.ConnectAsync(IPAddress.Loopback, new Uri(app.Urls.Single()).Port);
        var connection = client.GetStream();

        // The body is announced and never sent.
        await connection.WriteAsync(Encoding.ASCII.GetBytes(
            $"POST {path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: {mediaType}\r\nContent-Length: 50\r\n\r\n"));
        using var reader = new StreamReader(connection, Encoding.ASCII);
        var statusLine = await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(3));
        var headers = new List<string>();
        while (await reader.ReadLineAsync() is { Length: > 0 } header)
        {
            headers.Add(header);
        }

        Assert.StartsWith($"HTTP/1.1 {(int)status} ", statusLine);
        Assert.Contains("Content-Length: 0", headers);
    }

    [Fact]
    public async Task AFormTheServerCannotStore_IsNotBlamedOnTheClient()
    {
        using var factory = new ApiFactory(hostEnvironment: "Production", endpoints: MapEndpoints);
        using var client = factory.CreateClient();

        var response = await client.SendAsync(PostAs("multipart/form-data; boundary=zzz", "--zzz--", "/api/full-disk"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("", await response.Content.ReadAsStringAsync());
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

    [Theory]
    [InlineData("Floor=x", "body.Floor: Input has the wrong type")]
    [InlineData("Floor=1&Door.Width=is+not+valid+for+%27Floor%27.", "body.Width: Input has the wrong type")]
    [InlineData("Floor=1&Labels[k%27y]=secret", "body.k'y: Input has the wrong type")]
    public async Task ARefusedFieldOfAFormClass_IsNamedWithoutItsValue(string form, string error)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/form/room")
        {
            Content = new StringContent(form, Encoding.UTF8, "application/x-www-form-urlencoded"),
        };

        await AssertRefused(request, error);
    }

    [Theory]
    [InlineData("alone")]
    [InlineData("json")]
    [InlineData("format")]
    public async Task AnEndpointsOwnBadRequestException_KeepsItsStatusAndMessage(string cause)
    {
        await AssertRefused(Get($"/api/teapot/{cause}"), "Short and stout", status: (HttpStatusCode)418);
    }

    [Fact]
    public async Task NamesThatDifferByCase_AreToldApart()
    {
        await AssertRefused(Get("/api/mixed/x"), "path.id: Input should be a valid Int32");
        await AssertRefused(Get("/api/mixed/1?filter-id=x"), "query.filter-id: Input should be a valid Int32");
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

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestWithoutABody_ReachesAnEndpointWhoseBodyIsOptional(bool onKestrel)
    {
        using var factory = new ApiFactory(hostEnvironment: "Production", endpoints: MapEndpoints, onKestrel: onKestrel);
        using var client = factory.CreateServerClient();

        var without = await client.PostAsync("/api/devices/optional", null);
        var with = await client.SendAsync(Post("""{"name":"Door","owner":{"floor":1}}""", "/api/devices/optional"));

        Assert.Equal(HttpStatusCode.OK, without.StatusCode);
        Assert.Equal("no device, no type", await without.Content.ReadAsStringAsync());
        Assert.Equal("Door, application/json; charset=utf-8", await with.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("/api/devices", HttpStatusCode.BadRequest, "body: Field required")]
    [InlineData("/api/devices/inferred", HttpStatusCode.BadRequest, "body: Field required")]
    [InlineData("/api/unmapped", HttpStatusCode.NotFound, "Not found")]
    public async Task ARequestWithoutABody_IsToldWhatIsMissing(string path, HttpStatusCode status, string error)
    {
        await AssertRefused(new HttpRequestMessage(HttpMethod.Post, path), error, status: status);
        await AssertRefused(new HttpRequestMessage(HttpMethod.Post, path), error, status: status, onKestrel: true);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("text/plain")]
    public async Task AnOptionalBodyOfAnotherMediaType_IsRefusedAsAnyOther(string? mediaType)
    {
        await AssertRefused(
            PostAs(mediaType, "{}", "/api/devices/optional"),
            "body: Content-Type should be application/json",
            status: HttpStatusCode.UnsupportedMediaType);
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

    private static HttpRequestMessage PostAs(string? mediaType, string body, string path = "/api/devices")
    {
        var content = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
        if (mediaType is not null)
        {
            content.Headers.ContentType = MediaTypeHeaderValue.Parse(mediaType);
        }

        return new HttpRequestMessage(HttpMethod.Post, path) { Content = content };
    }

    private static async Task AssertRefused(
        HttpRequestMessage request,
        string error,
        string hostEnvironment = "Production",
        HttpStatusCode status = HttpStatusCode.BadRequest,
        bool onKestrel = false)
    {
        using var factory = new ApiFactory(hostEnvironment: hostEnvironment, endpoints: MapEndpoints, onKestrel: onKestrel);
        using var client = factory.CreateServerClient();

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
        app.MapPost("/api/devices/optional", (HttpRequest request, Device? device) =>
            $"{device?.Name ?? "no device"}, {request.ContentType ?? "no type"}");
        app.MapPost("/api/devices/semicolons", (Device device) => device.Name)
            .Add(endpoint =>
            {
                var bindAndRun = endpoint.RequestDelegate!;
                endpoint.RequestDelegate = context =>
                {
                    // The list separator of German, French and most other European cultures.
                    var culture = (CultureInfo)CultureInfo.InvariantCulture.Clone();
                    culture.TextInfo.ListSeparator = ";";
                    CultureInfo.CurrentUICulture = culture;
                    return bindAndRun(context);
                };
            });
        app.MapPost("/api/orders", (Order order) => order.Count);
        app.MapPost("/api/form", ([FromForm] int floor) => floor).DisableAntiforgery();
        app.MapPost("/api/upload", (IFormFile plan) => plan.Length).DisableAntiforgery();
        app.MapPost("/api/form/room", ([FromForm] Room room) => room.Floor).DisableAntiforgery();
        app.MapPost("/api/rooms/{number:int}", (int number, Owner owner) => owner.Floor + number);
        app.MapPost("/api/either", (Owner owner) => owner.Floor);
        app.MapPost("/api/either", (IFormFile plan) => plan.Length).DisableAntiforgery();
        app.MapPost("/api/small", (Owner owner) => owner.Floor).WithMetadata(new RequestSizeLimitAttribute(10));
        app.MapPost("/api/small/form", ([FromForm] int floor) => floor)
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(10));
        app.MapPost("/api/small/stream", async (Stream body) => await body.CopyToAsync(Stream.Null))
            .WithMetadata(new RequestSizeLimitAttribute(10));
        app.MapPost("/api/bare/{status:int}", (int status, [FromBody] JsonElement body) => Results.StatusCode(status));
        app.MapPost("/api/bare/form", ([FromForm] int floor) => Results.BadRequest()).DisableAntiforgery();
        app.MapPost("/api/own/unread/{status:int}", (HttpRequest request, int status) => Results.StatusCode(status))
            .Accepts<Owner>("application/json", "multipart/form-data")
            .WithMetadata(new RequestSizeLimitAttribute(10));
        app.MapPost("/api/own/read/{status:int}", async (HttpRequest request, int status) =>
        {
            await request.Body.CopyToAsync(Stream.Null);
            return Results.StatusCode(status);
        }).Accepts<IFormFile>("multipart/form-data");
        app.MapPost("/api/own/charset", (HttpRequest request) => "read").Accepts<Owner>("application/json; charset=utf-8");
        app.MapPost("/api/admin", (Owner owner) => owner.Floor).RequireHost("admin.example.com");
        app.MapPost("/api/admin/any", (Owner owner) => owner.Floor).RequireHost("*.example.net");
        app.MapPost("/api/admin/port", (Owner owner) => owner.Floor).RequireHost("*:81");
        app.MapPost("/api/full-disk", (IFormFile plan) => plan.Length)
            .DisableAntiforgery()
            .Add(endpoint =>
            {
                var bindAndRun = endpoint.RequestDelegate!;
                endpoint.RequestDelegate = context =>
                {
                    context.Features.Set<IFormFeature>(new FormOnAFullDisk());
                    return bindAndRun(context);
                };
            });
        app.MapGet("/api/mixed/{id}", (int id, [AsParameters] Filter filter) => id);
        app.MapGet("/api/teapot/{cause}", string (string cause) => throw (cause switch
        {
            "json" => new BadHttpRequestException("Short and stout", 418, new JsonException("cause")),
            "format" => new BadHttpRequestException("Short and stout", 418, new FormatException("cause")),
            _ => new BadHttpRequestException("Short and stout", 418),
        }));
    }

    private sealed class FormOnAFullDisk : IFormFeature
    {
        public bool HasFormContentType => true;

        public IFormCollection? Form { get; set; }

        public IFormCollection ReadForm()
        {
            throw new IOException("No space left on device");
        }

        public Task<IFormCollection> ReadFormAsync(CancellationToken cancellationToken)
        {
            return Task.FromException<IFormCollection>(new IOException("No space left on device"));
        }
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
        Dictionary<int, string>? Floors,
        Severity? Severity);

    private sealed record Filter([FromQuery(Name = "filter-id")] int? Id);

    private sealed class Door
    {
        public int Width { get; set; }
    }

    private sealed class Room
    {
        public int Floor { get; set; }

        public Door? Door { get; set; }

        public Dictionary<string, int>? Labels { get; set; }
    }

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
