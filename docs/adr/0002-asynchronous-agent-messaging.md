# Asynchronous agent messaging

The Go backend sends commands to the Commission Agent through RabbitMQ, and the agent returns events through RabbitMQ. Direct HTTP calls between them would make each caller depend on the other service being available at the time of the call.

Once either side commits a state change that requires a message, it must be able to publish that message even after a restart. Consumers must acknowledge messages only after processing is durable and handle repeat deliveries without repeating effects, such as saving a second Draft for the same result.
