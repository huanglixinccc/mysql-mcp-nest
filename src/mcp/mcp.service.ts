import { Injectable, OnModuleInit } from '@nestjs/common';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ToolsService } from './tools.service';
import { ToolsHandler } from './tools.handler';

@Injectable()
export class McpService implements OnModuleInit {
  private server!: Server;

  constructor(
    private readonly toolsService: ToolsService,
    private readonly toolsHandler: ToolsHandler,
  ) {}

  async onModuleInit() {
    this.server = new Server(
      { name: 'mysql-mcp-server', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );

    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.toolsService.getEnabledTools(),
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      try {
        const result = await this.toolsHandler.handle(name, (args as Record<string, any>) ?? {});
        return {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        };
      } catch (err: any) {
        return {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        };
      }
    });

    const transport = new StdioServerTransport();
    await this.server.connect(transport);
  }
}
