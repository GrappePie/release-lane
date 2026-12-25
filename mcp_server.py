"""Read-only MCP stdio adapter. No shell, network, upload or deployment tools."""
from typing import Literal
from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations
from release_lane import check, fixture

server = FastMCP("Release Lane")

@server.tool(annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False))
def check_release_fixture(fixture_id: Literal["catalog-ready", "billing-blocked"]) -> dict:
    """Evaluate a bundled synthetic release fixture with the same policy as the CLI."""
    return check(fixture(fixture_id))

if __name__ == "__main__":
    server.run(transport="stdio")
