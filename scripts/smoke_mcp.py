"""Exercise the server with the official MCP client over stdio."""
import asyncio
import json
import sys
from pathlib import Path
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

async def main():
    cwd = Path(__file__).resolve().parents[1]
    params = StdioServerParameters(command=sys.executable, args=[str(cwd / "mcp_server.py")])
    async with stdio_client(params) as (reader, writer):
        async with ClientSession(reader, writer) as session:
            await session.initialize()
            tools = (await session.list_tools()).tools
            assert [t.name for t in tools] == ["check_release_fixture"]
            assert tools[0].annotations.readOnlyHint
            for name, decision in (("catalog-ready", "ready"), ("billing-blocked", "blocked")):
                result = await session.call_tool("check_release_fixture", {"fixture_id": name})
                assert not result.isError, result
                evidence = result.structuredContent or json.loads(result.content[0].text)
                assert evidence["decision"] == decision, result
            result = await session.call_tool("check_release_fixture", {"fixture_id": "../secret"})
            assert result.isError, result
    print("MCP stdio smoke passed (ready, blocked, invalid ID)")

if __name__ == "__main__":
    asyncio.run(main())
