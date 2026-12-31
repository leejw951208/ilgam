import 'reflect-metadata';
import { type DynamicModule, Inject, type INestApplication, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AuthController } from './accounts/auth.controller.js';
import { AuthGuard } from './accounts/auth.guard.js';
import { LoginLimiter } from './accounts/login-limiter.js';
import { SessionService } from './accounts/sessions.js';
import { SetupService } from './accounts/setup.service.js';
import { TokenService } from './accounts/token.service.js';
import { TokensController } from './accounts/tokens.controller.js';
import { UsersController } from './accounts/users.controller.js';
import { ErrorFilter } from './common/errors.js';
import { CONFIG, type Config } from './config.js';
import { DB, type Db, openDb } from './db/db.js';
import { HolidaysController } from './holidays/holidays.controller.js';
import { BundlesController } from './projects/bundles.controller.js';
import { NewsController } from './projects/news.controller.js';
import { OptionsController } from './projects/options.controller.js';
import { ProjectsController } from './projects/projects.controller.js';
import { SlackController } from './projects/slack.controller.js';
import { SLACK_SEND, sendToSlack, type SlackSend } from './projects/slack-send.js';
import { SlackService } from './projects/slack.service.js';
import { PUSH_SEND, type PushSend, sendPush } from './push/push-send.js';
import { PushController } from './push/push.controller.js';
import { PushService } from './push/push.service.js';
import { CommentsController } from './tasks/comments.controller.js';
import { FilesController } from './tasks/files.controller.js';
import { TasksController } from './tasks/tasks.controller.js';

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}

  static register(config: Config, send: SlackSend, push: PushSend): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController, UsersController, TokensController, ProjectsController, BundlesController, OptionsController, SlackController, NewsController, TasksController, CommentsController, FilesController, HolidaysController, PushController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useFactory: () => openDb(config.databaseUrl) },
        { provide: SLACK_SEND, useValue: send },
        SlackService,
        { provide: PUSH_SEND, useValue: push },
        PushService,
        SessionService,
        TokenService,
        LoginLimiter,
        SetupService,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.$client.end();
  }
}

export async function createApp(
  config: Config, log = true, send: SlackSend = (url, text) => sendToSlack(url, text), push: PushSend = (...args) => sendPush(...args),
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config, send, push), log ? {} : { logger: ['error'] });
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.enableShutdownHooks();
  return app;
}
